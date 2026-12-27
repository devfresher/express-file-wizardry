import type { UploadApiOptions, UploadApiResponse, v2 } from 'cloudinary';
import { randomUUID } from 'crypto';
import type { Readable } from 'stream';
import { MB } from '../constants';
import { assertBoolean, assertNotReserved, assertOptions } from '../utils/options';
import type { OverwriteOption, StorageAdapter } from './types';

const RESERVED = [
  'public_id',
  'resource_type',
  'type',
  'overwrite',
  'async',
  'unsigned',
  'content_range',
  'x_unique_upload_id',
];
// Cloudinary accepts parts from 5mb, and at most 100mb in one request.
const MIN_PART_BYTES = 6 * MB;
const MAX_PART_BYTES = 20 * MB;
const TARGET_PARTS = 50;
const NOT_ALLOWED_IN_ID = /[?&#%<>+]/g;
const FILE_KEY = /^(image|video|raw)\/(upload|authenticated)\/(.+)$/s;

type ResourceType = 'image' | 'video' | 'raw';

export interface CloudinaryOptions extends OverwriteOption {
  /** `v2` from the `cloudinary` package, set up with your account. Its settings are never changed. */
  client: { uploader: Pick<typeof v2.uploader, 'upload_stream' | 'destroy'> };
  /**
   * `'public'`: anyone with the URL can open the file. Names are random, so URLs cannot be guessed.
   * `'authenticated'`: files only open through URLs you sign. Default: `'public'`.
   */
  access?: 'public' | 'authenticated';
  /** Extra Cloudinary upload options for every file, such as `folder`, `tags` or `eager`. */
  params?: UploadApiOptions;
}

export interface CloudinaryFile {
  publicId: string;
  resourceType: ResourceType;
}

const resourceTypeOf = (mimetype: string): ResourceType => {
  if (mimetype.startsWith('image/')) return 'image';
  return /^(?:video|audio)\//.test(mimetype) ? 'video' : 'raw';
};

/** Cloudinary adds the extension to image and video URLs itself, but not to raw files. */
const publicIdFor = (key: string, extension: string, resourceType: ResourceType): string => {
  const name = key.replace(NOT_ALLOWED_IN_ID, '_');
  const addsExtension = resourceType !== 'raw' && extension !== '' && name.endsWith(extension);
  return addsExtension ? name.slice(0, -extension.length) : name;
};

const toError = (error: unknown): Error => {
  if (error instanceof Error) return error;
  const { message, http_code } = (error ?? {}) as { message?: string; http_code?: number };
  return Object.assign(new Error(message ?? 'The Cloudinary request failed'), http_code !== undefined && { http_code });
};

const partsOf = async function* (stream: Readable, size: number): AsyncGenerator<{ data: Buffer; last: boolean }> {
  let held: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let rest = chunk;
    // A full part waits until more data follows, because it could be the last.
    while (length + rest.length > size) {
      const taken = size - length;
      yield { data: Buffer.concat([...held, rest.subarray(0, taken)]), last: false };
      rest = rest.subarray(taken);
      held = [];
      length = 0;
    }
    held.push(rest);
    length += rest.length;
  }
  yield { data: Buffer.concat(held), last: true };
};

/**
 * Stores files in Cloudinary: images and videos as such, and everything else, including PDFs, as raw
 * files. The key of a file looks like `image/upload/name`, and is all you need to remove it later.
 */
export function cloudinary(options: CloudinaryOptions & { access: 'authenticated' }): StorageAdapter<CloudinaryFile>;
export function cloudinary(
  options: CloudinaryOptions & { access?: 'public' },
): StorageAdapter<CloudinaryFile & { url: string }>;
export function cloudinary(options: CloudinaryOptions): StorageAdapter<CloudinaryFile & { url?: string }>;
export function cloudinary(options: CloudinaryOptions): StorageAdapter<CloudinaryFile & { url?: string }> {
  assertOptions(options, ['client', 'access', 'overwrite', 'params'], 'cloudinary');
  const { client, access = 'public', overwrite = false, params = {} } = options;
  if (typeof client?.uploader?.upload_stream !== 'function') {
    throw new TypeError("cloudinary: client must be v2 from the 'cloudinary' package");
  }
  if (access !== 'public' && access !== 'authenticated') {
    throw new TypeError("cloudinary: access must be 'public' or 'authenticated'");
  }
  assertBoolean(overwrite, 'cloudinary: overwrite');
  assertNotReserved(params, RESERVED, 'cloudinary: params');
  const type = access === 'public' ? 'upload' : 'authenticated';

  const send = (data: Buffer, settings: UploadApiOptions): Promise<UploadApiResponse> =>
    new Promise((resolve, reject) => {
      const request = client.uploader.upload_stream({ ...settings, disable_promises: true }, (error, result) => {
        if (error || !result) reject(toError(error));
        else resolve(result);
      });
      request.once('error', reject);
      request.end(data);
    });

  /** Buffers each part first. Streaming would keep requests open for slow clients, or hanging after a disconnect. */
  const sendInParts = async (stream: Readable, partSize: number, settings: UploadApiOptions) => {
    const uploadId = randomUUID();
    let sent = 0;
    let result: UploadApiResponse | undefined;
    for await (const { data, last } of partsOf(stream, partSize)) {
      const end = sent + data.length;
      const isWhole = last && sent === 0;
      const range = { content_range: `bytes ${sent}-${end - 1}/${last ? end : -1}`, x_unique_upload_id: uploadId };
      result = await send(data, isWhole ? settings : { ...settings, ...range });
      sent = end;
    }
    return result;
  };

  return {
    name: 'cloudinary',

    async store({ stream, key, mimetype, extension, maxSize }) {
      const resourceType = resourceTypeOf(mimetype);
      const partSize = Math.min(Math.max(MIN_PART_BYTES, Math.ceil(maxSize / TARGET_PARTS)), MAX_PART_BYTES);
      const result = await sendInParts(stream, partSize, {
        ...params,
        public_id: publicIdFor(key, extension, resourceType),
        resource_type: resourceType,
        type,
        overwrite,
      });

      if (typeof result?.public_id !== 'string') throw new Error('Cloudinary did not confirm the upload');
      // With overwrite off, Cloudinary answers with the older file as if the upload had worked.
      if (result.existing) throw new Error('A file with this key already exists in Cloudinary');
      return {
        key: `${resourceType}/${type}/${result.public_id}`,
        publicId: result.public_id,
        resourceType,
        ...(access === 'public' && { url: result.secure_url }),
      };
    },

    async remove(key) {
      const [, resourceType, deliveryType, publicId] = FILE_KEY.exec(key) ?? [];
      if (!publicId) {
        throw new TypeError("cloudinary: this is not a Cloudinary file key. Use the file's key, not its public ID");
      }

      const settings = { resource_type: resourceType as ResourceType, type: deliveryType as 'upload', invalidate: true };
      const response = await client.uploader.destroy(publicId, settings).catch((error: unknown) => {
        throw toError(error);
      });
      const { result } = response as { result?: string };
      if (result !== 'ok' && result !== 'not found') {
        throw new Error(`Cloudinary did not delete the file: ${String(result)}`);
      }
    },
  };
}
