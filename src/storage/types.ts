import type { Request } from 'express';
import type { Readable } from 'stream';
import type { FileMeta } from '../rules/types';

/** A file on its way to storage. Its type has already been checked. */
export interface IncomingFile extends FileMeta {
  /** The content. Fails if the file turns out to be too large or the client disconnects. */
  stream: Readable;
  /** Where to store the file. Already checked to be a safe relative path. */
  key: string;
  /** The stream never delivers more bytes than this. */
  maxSize: number;
}

export interface StoreContext {
  req: Request;
  /** Aborted when the upload fails for any reason, including another file being rejected. */
  signal: AbortSignal;
}

/** Where files go. `Stored` is what the storage adds to each file, such as a path or URL. */
export interface StorageAdapter<Stored extends object = object> {
  readonly name: string;
  /** Largest file this storage can take. Rules that allow more are refused at startup. */
  readonly maxFileSize?: number;
  /**
   * Reads the whole stream, stores it, and resolves once it is safely stored. If it rejects, it must
   * leave nothing behind: `remove` is only called for files whose `store` resolved.
   */
  store(file: IncomingFile, context: StoreContext): Promise<{ key: string } & Stored>;
  /** Deletes a file. Succeeds if it is already gone. */
  remove(key: string): Promise<void>;
}

/** The properties a storage adds to each file. */
export type StoredBy<S> = S extends StorageAdapter<infer Stored> ? Stored : never;

export interface OverwriteOption {
  /**
   * Let a file replace an existing one with the same key. Default: false.
   *
   * Be careful with this and fixed keys: if a request fails after its file replaced an older one,
   * the new file is removed and the old one cannot be brought back.
   */
  overwrite?: boolean;
}
