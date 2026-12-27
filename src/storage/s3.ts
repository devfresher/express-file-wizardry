import { DeleteObjectCommand, PutObjectCommandInput, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { assertOptions } from '../rules';
import type { StorageAdapter } from './adapter';
import { dispositionFor } from './disposition';

/** Decided for each file, so they cannot be set for all of them. */
const RESERVED = ['Bucket', 'Key', 'Body', 'ContentType', 'ContentLength', 'IfNoneMatch'] as const;

const MIN_PART_BYTES = 5 * 1024 ** 2;
const MAX_PARTS = 10_000;

export interface S3Options {
  /** Your own client, with its region and credentials. Works with any S3-compatible service. */
  client: S3Client;
  bucket: string;
  /**
   * Let a file replace an existing one with the same key. Default: false.
   *
   * Be careful with this and fixed keys: if a request fails after its file replaced an older one,
   * the new file is removed and the old one cannot be brought back.
   */
  overwrite?: boolean;
  /** Extra S3 settings for every file, such as `ServerSideEncryption`, `CacheControl` or `ACL`. */
  params?: Omit<Partial<PutObjectCommandInput>, (typeof RESERVED)[number]>;
}

export interface S3File {
  bucket: string;
  etag?: string;
}

/**
 * Streams files to Amazon S3 or a compatible service. Files are private unless your bucket or
 * `params` say otherwise. Everything except images, audio, video, PDFs and plain text is stored as a
 * download, so that HTML, SVG and similar files cannot run as pages on your storage domain.
 */
export const s3 = (options: S3Options): StorageAdapter<S3File> => {
  assertOptions(options, ['client', 'bucket', 'overwrite', 'params'], 's3');
  const { client, bucket, overwrite = false, params = {} } = options;
  if (typeof client?.send !== 'function') throw new TypeError('s3: client must be an S3Client');
  if (typeof bucket !== 'string' || bucket === '') throw new TypeError('s3: bucket is required');
  if (typeof overwrite !== 'boolean') throw new TypeError('s3: overwrite must be true or false');
  const reserved = RESERVED.find((name) => name in params);
  if (reserved) throw new TypeError(`s3: params cannot contain ${reserved}, because it is set for each file`);

  return {
    name: 's3',

    async store({ stream, key, mimetype, maxSize }) {
      const disposition = dispositionFor(mimetype, params.ContentDisposition);
      // Upload's own abort option is not used. It reports an abort while a request is still running, and
      // that file would then stay in the bucket. When an upload fails so does its stream, and Upload then
      // waits for its requests and deletes the parts.
      const upload = new Upload({
        client,
        partSize: Math.max(MIN_PART_BYTES, Math.ceil(maxSize / MAX_PARTS)),
        params: {
          ...params,
          ...(disposition && { ContentDisposition: disposition }),
          ...(!overwrite && { IfNoneMatch: '*' }),
          Bucket: bucket,
          Key: key,
          Body: stream,
          ContentType: mimetype,
        },
      });
      const { ETag: etag } = await upload.done();
      return { key, bucket, ...(etag !== undefined && { etag }) };
    },

    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
};
