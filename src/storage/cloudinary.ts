import type { UploadApiOptions, UploadApiResponse, v2 } from 'cloudinary';
import { randomUUID } from 'crypto';
import type { Readable } from 'stream';
import { assertOptions } from '../rules';
import type { StorageAdapter } from './adapter';

type ResourceType = 'image' | 'video' | 'raw';

/** Decided for each file, or relied on here, so they cannot be set for all files. */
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

const MB = 1024 ** 2;
// Cloudinary accepts parts from 5mb, and at most 100mb in one request.
const MIN_PART_BYTES = 6 * MB;
const MAX_PART_BYTES = 20 * MB;
const PARTS = 50;

/** Characters Cloudinary does not allow in a public ID. */
const NOT_ALLOWED = /[?&#%<>+]/g;

export interface CloudinaryOptions {
  /** `v2` from the `cloudinary` package, set up with your account. Its settings are never changed. */
  client: { uploader: Pick<typeof v2.uploader, 'upload_stream' | 'destroy'> };
  /**
   * `'public'`: anyone with the URL can open the file. Names are random, so URLs cannot be guessed.
   * `'authenticated'`: files only open through URLs you sign. Default: `'public'`.
   */
  access?: 'public' | 'authenticated';
  /**
   * Let a file replace an existing one with the same key. Default: false.
   *
   * Be careful with this and fixed keys: if a request fails after its file replaced an older one,
   * the new file is removed and the old one cannot be brought back.
   */
  overwrite?: boolean;
  /** Extra Cloudinary upload options for every file, such as `folder`, `tags` or `eager`. */
  params?: UploadApiOptions;
}

export interface CloudinaryFile {
  publicId: string;
  resourceType: ResourceType;
}

const resourceTypeOf = (mimetype: string): ResourceType => {
  if (mimetype.startsWith('image/')) return 'image';
  // Cloudinary handles audio as video.
  return /^(?:video|audio)\//.test(mimetype) ? 'video' : 'raw';
};

/** Cloudinary reports errors as plain objects. */
const toError = (error: unknown): Error => {
  if (error instanceof Error) return error;
  const { message, http_code } = (error ?? {}) as { message?: string; http_code?: number };
  return Object.assign(new Error(message ?? 'The Cloudinary request failed'), http_code !== undefined && { http_code });
};

/** Collects a stream into parts of exactly `size` bytes. The last one may be smaller, and is marked. */
const partsOf = async function* (stream: Readable, size: number): AsyncGenerator<{ data: Buffer; last: boolean }> {
  let held: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let rest = chunk;
    // A full part is only passed on once more data follows, because until then it could be the last.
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
  if (typeof overwrite !== 'boolean') throw new TypeError('cloudinary: overwrite must be true or false');
  const reserved = RESERVED.find((name) => name in params);
  if (reserved) throw new TypeError(`cloudinary: params cannot contain ${reserved}, because it is set for each file`);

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

  return {
    name: 'cloudinary',

    async store({ stream, key, mimetype, extension, maxSize }) {
      const resourceType = resourceTypeOf(mimetype);
      const name = key.replace(NOT_ALLOWED, '_');
      // Cloudinary adds the extension to image and video URLs itself, but not to raw files.
      const publicId =
        resourceType !== 'raw' && extension !== '' && name.endsWith(extension) ? name.slice(0, -extension.length) : name;
      const settings: UploadApiOptions = {
        ...params,
        public_id: publicId,
        resource_type: resourceType,
        type,
        overwrite,
      };

      // Each request is made only when all its data is here. Streaming into one would keep it open for as
      // long as a slow client takes, and leave it hanging for a minute if the client disconnects.
      const partSize = Math.min(Math.max(MIN_PART_BYTES, Math.ceil(maxSize / PARTS)), MAX_PART_BYTES);
      const uploadId = randomUUID();
      let sent = 0;
      let result: UploadApiResponse | undefined;
      for await (const { data, last } of partsOf(stream, partSize)) {
        const isWhole = last && sent === 0;
        const range = `bytes ${sent}-${sent + data.length - 1}/${last ? sent + data.length : -1}`;
        result = await send(data, isWhole ? settings : { ...settings, content_range: range, x_unique_upload_id: uploadId });
        sent += data.length;
      }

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
      const [, resourceType, deliveryType, publicId] = /^(image|video|raw)\/(upload|authenticated)\/(.+)$/s.exec(key) ?? [];
      if (!publicId)
        throw new TypeError("cloudinary: this is not a Cloudinary file key. Use the file's key, not its public ID");

      const settings = { resource_type: resourceType as ResourceType, type: deliveryType as 'upload', invalidate: true };
      const response = await client.uploader.destroy(publicId, settings).catch((error: unknown) => {
        throw toError(error);
      });
      const { result } = response as { result?: string };
      if (result !== 'ok' && result !== 'not found')
        throw new Error(`Cloudinary did not delete the file: ${String(result)}`);
    },
  };
}
