import { randomBytes } from 'crypto';
import { Request } from 'express';
import { StorageEngine } from 'multer';
import { UploadApiErrorResponse, UploadApiResponse, v2 as cloudinary } from 'cloudinary';
import { CloudinaryStorageTypeOptions } from './interfaces/storage';

type UploadedFile = Express.Multer.File;
type HandleCallback = Parameters<StorageEngine['_handleFile']>[2];

// Characters Cloudinary does not allow in a public ID, plus control characters.
// eslint-disable-next-line no-control-regex
const UNSAFE_PUBLIC_ID = /[?&#\\/%<>+\u0000-\u001f\u007f]/g;

const toError = (error: unknown): Error => {
  if (error instanceof Error) return error;
  const { message = 'Cloudinary request failed', ...details } = (error ?? {}) as Partial<UploadApiErrorResponse>;
  return Object.assign(new Error(message), details);
};

/**
 * Multer storage engine for Cloudinary.
 * Settings are passed with every call, so the application's own Cloudinary configuration is never changed.
 */
export class CloudinaryStorage implements StorageEngine {
  constructor(private readonly options: CloudinaryStorageTypeOptions) {}

  _handleFile(req: Request, file: UploadedFile, callback: HandleCallback): void {
    let settled = false;
    const finish: HandleCallback = (error, info) => {
      if (settled) return;
      settled = true;
      callback(error, info);
    };

    const name = file.originalname.replace(UNSAFE_PUBLIC_ID, '_');
    const upload = cloudinary.uploader.upload_stream(
      { ...this.options, public_id: `${Date.now()}-${randomBytes(4).toString('hex')}-${name}` },
      (error?: UploadApiErrorResponse, result?: UploadApiResponse) => {
        if (error || !result) return finish(toError(error));
        return finish(null, { path: result.secure_url, size: result.bytes, filename: result.public_id });
      },
    );

    upload.on('error', (error) => finish(toError(error)));
    file.stream.on('error', (error) => {
      upload.destroy();
      finish(error);
    });
    file.stream.pipe(upload);
  }

  _removeFile(req: Request, file: UploadedFile, callback: (error: Error | null) => void): void {
    this.destroy(file.filename, true).then(
      () => callback(null),
      (error) => callback(toError(error)),
    );
  }

  async destroy(publicId: string, invalidate?: boolean): Promise<void> {
    await cloudinary.uploader.destroy(publicId, { ...this.options, invalidate });
  }
}
