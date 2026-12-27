import { randomBytes } from 'crypto';
import { PassThrough } from 'stream';
import { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import { StorageEngine } from 'multer';
import multerS3 from 'multer-s3';
import { S3StorageTypeOptions } from './interfaces/storage';

type ContentTypeCallback = (error: unknown, mime?: string, stream?: NodeJS.ReadableStream) => void;

/** Accepts SDK v3 options, plus the SDK v2 names this package has always documented. */
export const createS3Client = (options: Omit<S3StorageTypeOptions, 'bucket' | 'acl'>): S3Client => {
  const { accessKeyId, secretAccessKey, sessionToken, s3ForcePathStyle, endpoint, ...rest } = options;
  const config: S3ClientConfig = { ...rest };

  if (accessKeyId || secretAccessKey) {
    if (!accessKeyId || !secretAccessKey) {
      throw new Error('S3 storage needs both accessKeyId and secretAccessKey, or neither.');
    }
    config.credentials = { accessKeyId, secretAccessKey, sessionToken };
  }

  if (s3ForcePathStyle !== undefined && config.forcePathStyle === undefined) config.forcePathStyle = s3ForcePathStyle;

  // SDK v2 accepted an endpoint without a protocol, SDK v3 does not.
  if (typeof endpoint === 'string') config.endpoint = endpoint.includes('://') ? endpoint : `https://${endpoint}`;
  else if (endpoint) config.endpoint = endpoint;

  return new S3Client(config);
};

/**
 * multer-s3 detects the type from the first chunk. On its own it waits forever for an empty file,
 * and never ends the upload if the client disconnects.
 */
const detectContentType = (req: Express.Request, file: Express.Multer.File, callback: ContentTypeCallback): void => {
  let output: NodeJS.ReadableStream | undefined;
  let answered = false;
  let failure: Error | undefined;

  file.stream.once('error', (error: Error) => {
    failure = error;
    if (output) (output as PassThrough).destroy(error);
    else if (!answered) {
      answered = true;
      callback(error);
    }
  });
  file.stream.once('end', () => {
    if (answered) return;
    answered = true;
    const empty = new PassThrough();
    empty.end();
    callback(null, 'application/octet-stream', empty);
  });

  multerS3.AUTO_CONTENT_TYPE(req as never, file, (error: unknown, mime?: string, stream?: NodeJS.ReadableStream) => {
    if (answered) return;
    answered = true;
    output = stream;
    if (failure && output) (output as PassThrough).destroy(failure);
    callback(error, mime, stream);
  });
};

export const createS3Storage = (s3: S3Client, bucket: string, acl: string = 'public-read'): StorageEngine =>
  multerS3({
    s3,
    bucket,
    acl,
    contentType: detectContentType,
    key: (req, file, callback) => {
      callback(null, `${Date.now()}-${randomBytes(4).toString('hex')}-${file.originalname}`);
    },
  });
