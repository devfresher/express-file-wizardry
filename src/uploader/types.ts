import type { Request } from 'express';
import type { IncomingMessage, ServerResponse } from 'http';
import type { UploadError } from '../errors';
import type { ArrayRule, FileMeta, FileRule, KeyFn } from '../rules/types';
import type { StorageAdapter, StoredBy } from '../storage/types';
import type { Size } from '../utils/size';

// Types `req.file` and `req.files` for apps that do not load `@types/multer`. Apps that do get both, so every
// property here must be declared exactly as it is there.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Multer {
      interface File {
        fieldname: string;
        originalname: string;
        mimetype: string;
        size: number;
        /** Only with disk storage. */
        path: string;
        /** Only with memory storage. */
        buffer: Buffer;
      }
    }
    interface Request {
      file?: Multer.File | undefined;
      files?: { [fieldname: string]: Multer.File[] } | Multer.File[] | undefined;
    }
  }
}

/** A stored file, including what its storage adds, such as `path` or `buffer`. */
export type UploadedFile<S = StorageAdapter> = FileMeta & {
  /** Size in bytes, counted while the file was received. */
  size: number;
  /** Identifies the file in its storage. Keep this to remove the file later. */
  key: string;
} & StoredBy<S>;

export interface UploaderOptions<S extends StorageAdapter = StorageAdapter> {
  /** Where files go. Default: `memory()`. */
  storage?: S;
  /** Chooses where each file is stored. Default: a random name with the right extension. */
  key?: KeyFn;
  /** Turns an upload error into your app's own error. May be async. If it returns nothing, the original is used. */
  onError?: (error: UploadError, req: Request) => unknown;
  /**
   * Remove the files of this upload if the response finishes with status 400 or higher. Default: false.
   * A client disconnect, or an Express 4 async handler that rejects without a response, keeps the files.
   */
  cleanupRejected?: boolean;
  /** Called if that removal fails. The response has already been sent. */
  onCleanupError?: (errors: readonly unknown[], req: Request) => unknown;
}

export interface RouteOptions<S extends StorageAdapter = StorageAdapter> {
  /** Largest size of the whole request. Default: all files at their largest, plus 1mb. */
  maxTotalSize?: Size;
  /** Storage for this route only. */
  storage?: S;
  /** Overrides the uploader's `cleanupRejected` for this route. */
  cleanupRejected?: boolean;
}

/** Express middleware that also gives typed access to the files it received. */
export interface UploadMiddleware<Files> {
  (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void): void;
  /** The files this middleware received. Throws if it did not run for this request. */
  get(req: IncomingMessage): Files;
}

/** Makes misspelt options a compile error, which TypeScript does not do by itself for generic arguments. */
type Exact<R, Allowed> = R & Record<Exclude<keyof R, keyof Allowed>, never>;
type MaybeMissing<R> = 'optional' extends keyof R ? (R['optional'] extends false ? never : undefined) : never;
type SingleResult<R, S> = UploadedFile<S> | MaybeMissing<R>;
type FieldResult<R, S> = 'maxFiles' extends keyof R
  ? UploadedFile<S>[] | (undefined extends R['maxFiles'] ? SingleResult<R, S> : never)
  : SingleResult<R, S>;

export interface Uploader<S extends StorageAdapter> {
  /** One file. */
  single<const R extends FileRule, T extends StorageAdapter = S>(
    field: string,
    rule: Exact<R, FileRule>,
    options?: RouteOptions<T>,
  ): UploadMiddleware<SingleResult<R, T>>;
  /** Several files in one field. */
  array<T extends StorageAdapter = S>(
    field: string,
    rule: ArrayRule,
    options?: RouteOptions<T>,
  ): UploadMiddleware<UploadedFile<T>[]>;
  /** Several fields, each with its own rule. A rule with `maxFiles` gives an array, otherwise one file. */
  fields<const R extends Readonly<Record<string, ArrayRule>>, T extends StorageAdapter = S>(
    rules: { readonly [F in keyof R]: Exact<R[F], ArrayRule> },
    options?: RouteOptions<T>,
  ): UploadMiddleware<{ -readonly [F in keyof R]: FieldResult<R[F], T> }>;
  /** Deletes a stored file. Succeeds if it is already gone. Pass the file itself if its route has its own storage. */
  remove(file: { key: string } | string): Promise<void>;
}
