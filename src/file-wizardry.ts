import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { NextFunction, Request, RequestHandler, Response } from 'express';
import multer, { DiskStorageOptions, FileFilterCallback } from 'multer';
import { CloudinaryStorage } from './cloudinary-storage';
import { UploadOptions, mimeTypes, storage } from './interfaces';
import { createS3Client, createS3Storage } from './s3-storage';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by `FileWizardry.upload()` when the upload failed. Check it before using the files. */
      fileValidationError?: Error;
    }
  }
}

type UploadedFile = Express.Multer.File;

const DEFAULT_DESTINATION = 'uploads';

/**
 * Handles file uploads with various storage options.
 *
 * @remarks
 * This class provides a flexible and modular approach to handle file uploads in an Express application. It supports different storage types, including memory, disk, Amazon S3 and Cloudinary.
 *
 * @public
 * @author Usman Soliu (@devfresher)
 */
export class FileWizardry {
  private storage!: multer.StorageEngine;

  private readonly diskFolders = new Set<string>();

  private s3Client?: S3Client;

  private cloudinaryStorage?: CloudinaryStorage;

  /**
   * @param initialStorageType - Initial storage type.
   * @param options - Storage options.
   */
  constructor(initialStorageType: storage.StorageType = 'memory', options?: storage.StorageTypeConfiguration) {
    this.setStorageType(initialStorageType, options);
  }

  /**
   * Retrieve the current storage engine used for file uploads.
   *
   * @public
   * @returns The current Multer storage engine.
   */
  public getStorage = (): multer.StorageEngine => this.storage;

  /**
   * Middleware for handling file uploads.
   *
   * Failures are reported on `req.fileValidationError`. The route still runs, so it must check that property.
   *
   * @public
   * @param options - Upload options.
   * @returns Express middleware for handling file uploads.
   */
  public upload = (options: UploadOptions): RequestHandler => {
    const allowMultiple = options.multiFile || false;
    const maxSize = options.maxSize || Infinity;
    const fieldName = options.fieldName || (allowMultiple ? 'uploadFiles' : 'uploadFile');

    let engine: multer.StorageEngine | undefined;
    let multerUpload: RequestHandler;

    return (req: Request, res: Response, next: NextFunction) => {
      // setStorageType() may be called after the route is defined, so follow the current engine.
      if (engine !== this.storage) {
        engine = this.storage;
        const instance = multer({
          storage: engine,
          fileFilter: this.fileFilter(options.formats),
          limits: { fileSize: Math.floor(maxSize) },
        });
        multerUpload = allowMultiple ? instance.array(fieldName) : instance.single(fieldName);
      }
      const currentEngine = engine;

      multerUpload(req, res, (err: unknown) => {
        if (err) {
          const error = err as Error & { code?: string };
          if (!allowMultiple && error.code === 'LIMIT_FILE_SIZE') {
            error.message = `File size exceeds the allowed limit of ${maxSize} bytes.`;
          } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
            // multer 2 reworded this message. Keep the one existing apps may be matching.
            error.message = 'Unexpected field';
          }
          req.fileValidationError = error;
          this.forgetFiles(req);
          return next();
        }

        if (req.fileValidationError) {
          // Another file in the request was rejected, so do not keep the ones already stored.
          const stored = this.forgetFiles(req);
          void this.removeFiles(currentEngine, req, stored).then(() => next());
          return undefined;
        }

        if (allowMultiple ? !req.files : !req.file) {
          req.fileValidationError = new Error(allowMultiple ? 'No files uploaded.' : 'No file uploaded.');
        }
        return next();
      });
    };
  };

  /**
   * Deletes a file based on the specified storage type and options.
   *
   * Invalid options throw immediately. A failed deletion rejects the returned promise.
   *
   * @public
   * @param storageType - the type of storage for the file
   * @param option - the options for file deletion based on the storage type
   */
  public deleteFile(storageType: storage.StorageType, option: storage.DeletionOptions): Promise<void> {
    switch (storageType) {
      case 'memory':
        throw new Error('File in memory storage cannot be deleted.');
      case 'disk':
        return this.deleteFileFromDisk((option as storage.DiskDeleteOption).path);
      case 'amazons3': {
        if (!option) throw new Error('S3 storage options are required. Provide options for S3 storage.');
        const { key, Bucket: bucket } = option as storage.S3DeleteOption;
        return this.deleteFileFromS3(key, bucket);
      }
      case 'cloudinary': {
        if (!option) throw new Error('Cloudinary storage options are required. Provide options for cloudinary storage.');
        const { public_id: publicId } = option as storage.CloudinaryDeleteOption;
        return (this.cloudinaryStorage ?? new CloudinaryStorage({})).destroy(publicId);
      }
      default:
        throw new Error('Invalid storage type.');
    }
  }

  /**
   * Set the storage type for file uploads.
   *
   * @public
   * @param storageType - Storage type.
   * @param options - Storage options.
   * @returns void
   */
  public setStorageType(storageType: storage.StorageType, options?: storage.StorageTypeConfiguration): void {
    switch (storageType) {
      case 'memory':
        this.storage = multer.memoryStorage();
        break;
      case 'disk':
        this.setDiskStorage(options as DiskStorageOptions);
        break;
      case 'amazons3': {
        if (!options) throw new Error('S3 storage options are required. Provide options for S3 storage.');

        const { bucket, acl, ...clientOptions } = options as storage.S3StorageTypeOptions;
        this.s3Client = createS3Client(clientOptions);
        this.storage = createS3Storage(this.s3Client, bucket, acl);
        break;
      }
      case 'cloudinary':
        if (!options) throw new Error('Cloudinary storage options are required. Provide options for cloudinary storage.');

        this.cloudinaryStorage = new CloudinaryStorage(options as storage.CloudinaryStorageTypeOptions);
        this.storage = this.cloudinaryStorage;
        break;
      default:
        throw new Error('Invalid storage type.');
    }
  }

  private setDiskStorage(options?: DiskStorageOptions): void {
    const configured = options?.destination || DEFAULT_DESTINATION;
    let destination: DiskStorageOptions['destination'];

    if (typeof configured === 'string') {
      this.diskFolders.add(path.resolve(configured));
      destination = configured;
    } else {
      destination = (req, file, cb) =>
        configured(req, file, (error, folder) => {
          if (!error) this.diskFolders.add(path.resolve(folder));
          cb(error, folder);
        });
    }

    this.storage = multer.diskStorage({
      destination,
      filename: (req, file, cb) => {
        cb(null, `${Date.now()}-${randomBytes(4).toString('hex')}-${file.originalname}`);
      },
    });
  }

  /**
   * `target` may be a file name, the `path` reported on the uploaded file, or relative to `uploads`
   * as in earlier versions. It must be inside a folder this instance stores files in.
   */
  private deleteFileFromDisk(target: string): Promise<void> {
    const folders = this.diskFolders.size > 0 ? [...this.diskFolders] : [path.resolve(DEFAULT_DESTINATION)];
    const bases = [...folders, path.resolve(DEFAULT_DESTINATION), process.cwd()];
    const isInside = (file: string) =>
      folders.some((folder) => {
        const relative = path.relative(folder, file);
        return relative !== '' && relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
      });

    const candidates = bases.map((base) => path.resolve(base, target)).filter(isInside);
    if (candidates.length === 0) throw new Error('The file to delete is outside the upload folder.');

    try {
      const existing = candidates.find((candidate) => fs.existsSync(candidate));
      if (existing) fs.unlinkSync(existing);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private async deleteFileFromS3(key: string, bucket: string): Promise<void> {
    this.s3Client ??= new S3Client({});
    await this.s3Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  /** Clears the files from the request and returns the ones that were there. */
  private forgetFiles(req: Request): UploadedFile[] {
    const files = Array.isArray(req.files) ? req.files : [];
    if (req.file) files.push(req.file);
    if (req.files) req.files = [];
    req.file = undefined;
    return files;
  }

  private async removeFiles(engine: multer.StorageEngine, req: Request, files: UploadedFile[]): Promise<void> {
    const errors: Error[] = [];
    await Promise.all(
      files.map(
        (file) =>
          new Promise<void>((resolve) => {
            engine._removeFile(req, file, (error) => {
              if (error) errors.push(error);
              resolve();
            });
          }),
      ),
    );
    if (errors.length > 0 && req.fileValidationError) Object.assign(req.fileValidationError, { storageErrors: errors });
  }

  /**
   * Filter files based on supported formats.
   *
   * @private
   * @param supportedFormats - Array of supported file formats.
   * @returns Multer file filter callback.
   */
  private fileFilter = (supportedFormats: mimeTypes.UploadMimeType[]) => {
    return (req: Request, file: UploadedFile, cb: FileFilterCallback) => {
      if (!(supportedFormats as string[]).includes(file.mimetype)) {
        const errorMessage = Array.isArray(supportedFormats)
          ? `Invalid file format. Please upload a ${supportedFormats.join(' or ')} file.`
          : `Invalid file format. Please upload a file with one of the following formats: ${supportedFormats}.`;

        req.fileValidationError = new Error(errorMessage);
        return cb(null, false);
      }

      // No errors, accept the file
      return cb(null, true);
    };
  };
}
