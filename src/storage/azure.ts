import type { BlobHTTPHeaders, BlockBlobUploadStreamOptions } from '@azure/storage-blob';
import type { Readable } from 'stream';
import { assertOptions } from '../rules';
import type { StorageAdapter } from './adapter';
import { dispositionFor } from './disposition';

const PARAMS = ['blobHTTPHeaders', 'metadata', 'tags', 'tier', 'encryptionScope', 'customerProvidedKey'] as const;
/** Decided for each file, so they cannot be set for all of them. */
const RESERVED_HEADERS = ['blobContentType', 'blobContentMD5'] as const;

// A file can have 50,000 blocks, so this allows for about 195gb. Each upload holds up to 4 blocks in memory.
const BLOCK_BYTES = 4 * 1024 ** 2;
const BLOCKS_AT_ONCE = 4;

/**
 * The parts of a `ContainerClient` used here. The Azure package has separate types for ES modules and
 * CommonJS, and its classes do not match each other, so naming the class would only work with one.
 */
export interface AzureContainer {
  readonly containerName: string;
  getBlockBlobClient(name: string): {
    uploadStream(
      stream: Readable,
      bufferSize: number,
      maxConcurrency: number,
      options: BlockBlobUploadStreamOptions,
    ): Promise<{ etag?: string }>;
    deleteIfExists(options: { deleteSnapshots: 'include' }): Promise<unknown>;
  };
}

export interface AzureOptions {
  /** Your own `ContainerClient`, such as `blobServiceClient.getContainerClient('uploads')`. */
  container: AzureContainer;
  /**
   * Let a file replace an existing one with the same key. Default: false.
   *
   * Be careful with this and fixed keys: if a request fails after its file replaced an older one,
   * the new file is removed and the old one cannot be brought back.
   */
  overwrite?: boolean;
  /** Extra Azure settings for every file, such as `metadata`, `tier` or `blobHTTPHeaders`. */
  params?: Pick<BlockBlobUploadStreamOptions, Exclude<(typeof PARAMS)[number], 'blobHTTPHeaders'>> & {
    blobHTTPHeaders?: Omit<BlobHTTPHeaders, (typeof RESERVED_HEADERS)[number]>;
  };
}

export interface AzureFile {
  container: string;
  etag?: string;
}

/**
 * Streams files to Azure Blob Storage. Files are private unless your container allows public access.
 * Everything except images, audio, video, PDFs and plain text is stored as a download, so that HTML, SVG
 * and similar files cannot run as pages on your storage domain.
 */
export const azure = (options: AzureOptions): StorageAdapter<AzureFile> => {
  assertOptions(options, ['container', 'overwrite', 'params'], 'azure');
  const { container, overwrite = false, params = {} } = options;
  if (typeof container?.getBlockBlobClient !== 'function') throw new TypeError('azure: container must be a ContainerClient');
  if (typeof overwrite !== 'boolean') throw new TypeError('azure: overwrite must be true or false');
  assertOptions(params, PARAMS, 'azure params');
  const headers: BlobHTTPHeaders = params.blobHTTPHeaders ?? {};
  const reserved = RESERVED_HEADERS.find((name) => name in headers);
  if (reserved) throw new TypeError(`azure: blobHTTPHeaders cannot contain ${reserved}, because it is set for each file`);

  return {
    name: 'azure',

    async store({ stream, key, mimetype }) {
      const disposition = dispositionFor(mimetype, headers.blobContentDisposition);
      // A file only appears once all its blocks are there and have been confirmed, so a failed upload leaves
      // none. The abort signal is not passed on: aborting while Azure confirms could leave a file behind.
      const { etag } = await container.getBlockBlobClient(key).uploadStream(stream, BLOCK_BYTES, BLOCKS_AT_ONCE, {
        ...params,
        blobHTTPHeaders: {
          ...headers,
          blobContentType: mimetype,
          ...(disposition && { blobContentDisposition: disposition }),
        },
        conditions: overwrite ? {} : { ifNoneMatch: '*' },
      });
      return { key, container: container.containerName, ...(etag !== undefined && { etag }) };
    },

    async remove(key) {
      await container.getBlockBlobClient(key).deleteIfExists({ deleteSnapshots: 'include' });
    },
  };
};
