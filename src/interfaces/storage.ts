import type { ObjectCannedACL, S3ClientConfig } from '@aws-sdk/client-s3';
import type { ConfigOptions } from 'cloudinary';
import type { DiskStorageOptions } from 'multer';

declare type StorageType = 'memory' | 'disk' | 'amazons3' | 'cloudinary';

declare type S3StorageTypeOptions = S3ClientConfig & {
  bucket: string;
  /** Access key. Leave out both keys to use the SDK's default credential chain. */
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  /** Canned ACL for uploaded objects. Default: 'public-read'. Set 'private' unless files must be public. */
  acl?: ObjectCannedACL;
  /** @deprecated Use forcePathStyle. */
  s3ForcePathStyle?: boolean;
  /** @deprecated Ignored. SDK v3 always uses signature version 4. */
  signatureVersion?: string;
};

declare type CloudinaryStorageTypeOptions = ConfigOptions & { folder?: string };

declare type StorageTypeConfiguration = S3StorageTypeOptions | DiskStorageOptions | CloudinaryStorageTypeOptions;

declare type S3DeleteOption = {
  Bucket: string;
  key: string;
};

declare type CloudinaryDeleteOption = {
  public_id: string;
};

declare type DiskDeleteOption = {
  path: string;
};
declare type DeletionOptions = S3DeleteOption | CloudinaryDeleteOption | DiskDeleteOption;

export type {
  CloudinaryStorageTypeOptions,
  DiskStorageOptions,
  S3DeleteOption,
  CloudinaryDeleteOption,
  DiskDeleteOption,
  DeletionOptions,
  StorageType,
  StorageTypeConfiguration,
  S3StorageTypeOptions,
};
