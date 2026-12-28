import type { BlobHTTPHeaders, BlockBlobUploadStreamOptions } from '@azure/storage-blob';
import type { Readable } from 'stream';
import { MB } from '../constants';
import { assertBoolean, assertNotReserved, assertOptions } from '../utils/options';
import { dispositionFor } from './disposition';
import type { OverwriteOption, StorageAdapter } from './types';

const PARAMS = ['blobHTTPHeaders', 'metadata', 'tags', 'tier', 'encryptionScope', 'customerProvidedKey'] as const;
const RESERVED_HEADERS = ['blobContentType', 'blobContentMD5'] as const;
/** A file can have 50,000 blocks, so this allows for about 195gb. */
const BLOCK_BYTES = 4 * MB;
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

export interface AzureOptions extends OverwriteOption {
  /** Your own `ContainerClient`, such as `blobServiceClient.getContainerClient('uploads')`. */
  container: AzureContainer;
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
 * Everything except images other than SVG, audio, video, PDFs and plain text is stored as a download, so
 * that HTML, SVG and similar files cannot run as pages on your storage domain.
 */
export const azure = (options: AzureOptions): StorageAdapter<AzureFile> => {
  assertOptions(options, ['container', 'overwrite', 'params'], 'azure');
  const { container, overwrite = false, params = {} } = options;
  if (typeof container?.getBlockBlobClient !== 'function') throw new TypeError('azure: container must be a ContainerClient');
  assertBoolean(overwrite, 'azure: overwrite');
  assertOptions(params, PARAMS, 'azure params');
  const headers: BlobHTTPHeaders = params.blobHTTPHeaders ?? {};
  assertNotReserved(headers, RESERVED_HEADERS, 'azure: blobHTTPHeaders');

  return {
    name: 'azure',

    async store({ stream, key, mimetype }) {
      const disposition = dispositionFor(mimetype, headers.blobContentDisposition);
      // A file only appears once all its blocks are confirmed, so a failed upload leaves none. The abort
      // signal is not passed on: aborting while Azure confirms could leave a file behind.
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
