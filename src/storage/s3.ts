import { DeleteObjectCommand, PutObjectCommandInput, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { MB } from '../constants';
import { assertBoolean, assertNotReserved, assertOptions } from '../utils/options';
import { dispositionFor } from './disposition';
import type { OverwriteOption, StorageAdapter } from './types';

const RESERVED = ['Bucket', 'Key', 'Body', 'ContentType', 'ContentLength', 'IfNoneMatch'] as const;
const MIN_PART_BYTES = 5 * MB;
const MAX_PARTS = 10_000;

export interface S3Options extends OverwriteOption {
  /** Your own client, with its region and credentials. Works with any S3-compatible service. */
  client: S3Client;
  bucket: string;
  /** Extra S3 settings for every file, such as `ServerSideEncryption`, `CacheControl` or `ACL`. */
  params?: Omit<Partial<PutObjectCommandInput>, (typeof RESERVED)[number]>;
}

export interface S3File {
  bucket: string;
  etag?: string;
}

/**
 * Streams files to Amazon S3 or a compatible service. Files are private unless your bucket or
 * `params` say otherwise. Everything except images other than SVG, audio, video, PDFs and plain text is
 * stored as a download, so that HTML, SVG and similar files cannot run as pages on your storage domain.
 */
export const s3 = (options: S3Options): StorageAdapter<S3File> => {
  assertOptions(options, ['client', 'bucket', 'overwrite', 'params'], 's3');
  const { client, bucket, overwrite = false, params = {} } = options;
  if (typeof client?.send !== 'function') throw new TypeError('s3: client must be an S3Client');
  if (typeof bucket !== 'string' || bucket === '') throw new TypeError('s3: bucket is required');
  assertBoolean(overwrite, 's3: overwrite');
  assertNotReserved(params, RESERVED, 's3: params');

  return {
    name: 's3',

    async store({ stream, key, mimetype, maxSize }) {
      const disposition = dispositionFor(mimetype, params.ContentDisposition);
      // Upload's own abort option is not used: it reports an abort while a request is still running, and
      // that file would stay in the bucket. A failed stream makes Upload wait and delete the parts.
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
