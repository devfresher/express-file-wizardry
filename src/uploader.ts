import type { Request, Response } from 'express';
import type { IncomingMessage, ServerResponse } from 'http';
import { discardBody } from './body';
import { UploadError } from './errors';
import { ReceivedFiles, StoredFile, UploadPlan, receiveFiles } from './receive';
import { ArrayRule, CompiledRule, FileMeta, FileRule, KeyFn, assertOptions, compileRule, defaultTotalSize } from './rules';
import { Size, parseSize } from './size';
import type { StorageAdapter, StoredBy } from './storage/adapter';
import { memory } from './storage/memory';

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
}

export interface RouteOptions<S extends StorageAdapter = StorageAdapter> {
  /** Largest size of the whole request. Default: all files at their largest, plus 1mb. */
  maxTotalSize?: Size;
  /** Storage for this route only. */
  storage?: S;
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

const assertStorage = (storage: StorageAdapter): void => {
  if (typeof storage?.store !== 'function' || typeof storage.remove !== 'function') {
    throw new TypeError('storage must be a storage adapter, such as disk({ directory })');
  }
};

const isMultipart = (req: IncomingMessage): boolean =>
  /^multipart\/form-data\s*(?:;|$)/i.test(req.headers['content-type'] ?? '');

/** Only an object is a usable error. Express treats nothing as success, and 'route' as "skip this route". */
const isUsableError = (value: unknown): boolean => typeof value === 'object' && value !== null;

/** Creates an uploader. Mistakes in its options or rules throw here, when the app starts. */
export function createUploader(
  options?: UploaderOptions & { storage?: undefined },
): Uploader<StorageAdapter<{ buffer: Buffer }>>;
export function createUploader<S extends StorageAdapter>(options: UploaderOptions<S> & { storage: S }): Uploader<S>;
export function createUploader(options: UploaderOptions = {}): Uploader<StorageAdapter> {
  assertOptions(options, ['storage', 'key', 'onError'], 'createUploader');
  const { key, onError } = options;
  const defaultStorage: StorageAdapter = options.storage ?? memory();
  assertStorage(defaultStorage);
  if (key !== undefined && typeof key !== 'function') throw new TypeError('createUploader: key must be a function');
  if (onError !== undefined && typeof onError !== 'function') {
    throw new TypeError('createUploader: onError must be a function');
  }

  const storageOf = new WeakMap<object, StorageAdapter>();

  const toAppError = async (error: unknown, req: Request): Promise<unknown> => {
    if (!(error instanceof UploadError) || !onError) return error;
    try {
      const replacement = await onError(error, req);
      return isUsableError(replacement) ? replacement : error;
    } catch (thrown) {
      return isUsableError(thrown) ? thrown : error;
    }
  };

  /** Everything the three upload shapes have in common. `finish` fills in `req` and returns what `get` gives. */
  const createMiddleware = <Files>(
    compiled: readonly CompiledRule[],
    route: RouteOptions,
    finish: (received: ReceivedFiles, req: Request) => unknown,
  ): UploadMiddleware<Files> => {
    assertOptions(route, ['maxTotalSize', 'storage'], 'route options');
    const storage = route.storage ?? defaultStorage;
    assertStorage(storage);
    for (const { field, maxSize } of compiled) {
      if (storage.maxFileSize !== undefined && maxSize > storage.maxFileSize) {
        throw new TypeError(
          `Upload field '${field}': maxSize is ${maxSize} bytes, but ${storage.name} storage takes at most ${storage.maxFileSize}`,
        );
      }
    }

    const maxTotalSize =
      route.maxTotalSize === undefined ? defaultTotalSize(compiled) : parseSize(route.maxTotalSize, 'maxTotalSize');
    const plan: UploadPlan = {
      rules: new Map(compiled.map((rule) => [rule.field, rule])),
      storage,
      maxTotalSize,
      ...(key && { key }),
    };
    const results = new WeakMap<IncomingMessage, unknown>();

    const run = async (req: Request, res: Response, onBytes: (length: number) => void): Promise<ReceivedFiles> => {
      if (!isMultipart(req)) {
        if (compiled.every((rule) => rule.optional)) return new Map();
        throw new UploadError('NOT_MULTIPART');
      }
      if (Number(req.headers['content-length']) > maxTotalSize) throw new UploadError('REQUEST_TOO_LARGE');
      return receiveFiles(req, res, plan, onBytes);
    };

    const middleware = (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void): void => {
      const [req, res] = [request as Request, response as Response];
      let bytes = 0;
      const count = (length: number): void => {
        bytes += length;
      };
      void run(req, res, count).then(
        (received) => {
          for (const file of [...received.values()].flat()) storageOf.set(file, storage);
          results.set(req, finish(received, req));
          next();
        },
        async (error: unknown) => {
          discardBody(req, res, maxTotalSize - bytes);
          next(await toAppError(error, req));
        },
      );
    };

    const get = (req: IncomingMessage): Files => {
      if (!results.has(req)) {
        throw new Error('This upload middleware has not run for this request. Add it to the route before the handler');
      }
      return results.get(req) as Files;
    };
    return Object.assign(middleware, { get });
  };

  return {
    single: (field, rule, route = {}) =>
      createMiddleware([compileRule(field, rule, false)], route, (received, req) => {
        const file = received.get(field)?.[0];
        if (file) Object.assign(req, { file });
        return file;
      }),

    array: (field, rule, route = {}) =>
      createMiddleware([compileRule(field, rule, true)], route, (received, req) => {
        const files = [...(received.get(field) ?? [])];
        Object.assign(req, { files });
        return files;
      }),

    fields: (rules, route = {}) => {
      if (typeof rules !== 'object' || rules === null || Object.keys(rules).length === 0) {
        throw new TypeError('fields: an object with a rule for each field is required');
      }
      const compiled = Object.entries(rules).map(([field, rule]) =>
        compileRule(field, rule, (rule as ArrayRule | undefined)?.maxFiles !== undefined),
      );
      return createMiddleware(compiled, route, (received, req) => {
        const filesOf = (field: string): StoredFile[] => [...(received.get(field) ?? [])];
        const present = compiled.filter(({ field }) => filesOf(field).length > 0);
        // The same shape multer gives: an array for every field that has files.
        Object.assign(req, { files: Object.fromEntries(present.map(({ field }) => [field, filesOf(field)])) });
        return Object.fromEntries(
          compiled.map(({ field, multiple }) => [field, multiple ? filesOf(field) : filesOf(field)[0]]),
        );
      });
    },

    async remove(file) {
      const fileKey = typeof file === 'string' ? file : file?.key;
      if (typeof fileKey !== 'string' || fileKey === '') throw new TypeError('remove: a file or key is required');
      await ((typeof file === 'object' && storageOf.get(file)) || defaultStorage).remove(fileKey);
    },
  };
}
