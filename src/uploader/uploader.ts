import type { Request } from 'express';
import type { ReceivedFiles, StoredFile } from '../request/types';
import { compileRule, defaultTotalSize } from '../rules/compile';
import type { ArrayRule, CompiledRule } from '../rules/types';
import { memory } from '../storage/memory';
import type { StorageAdapter } from '../storage/types';
import { assertBoolean, assertOptionalFunction, assertOptions } from '../utils/options';
import { parseSize } from '../utils/size';
import { createMiddleware } from './middleware';
import type { RouteOptions, UploadMiddleware, Uploader, UploaderOptions } from './types';

const assertStorage = (storage: StorageAdapter): void => {
  if (typeof storage?.store !== 'function' || typeof storage.remove !== 'function') {
    throw new TypeError('storage must be a storage adapter, such as disk({ directory })');
  }
};

const assertStorable = (rules: readonly CompiledRule[], { name, maxFileSize = Infinity }: StorageAdapter): void => {
  const tooLarge = rules.find((rule) => rule.maxSize > maxFileSize);
  if (tooLarge) {
    throw new TypeError(
      `Upload field '${tooLarge.field}': maxSize is ${tooLarge.maxSize} bytes, but ${name} storage takes at most ${maxFileSize}`,
    );
  }
};

const filesOf = (received: ReceivedFiles, field: string): StoredFile[] => [...(received.get(field) ?? [])];

/** Creates an uploader. Mistakes in its options or rules throw here, when the app starts. */
export function createUploader(
  options?: UploaderOptions & { storage?: undefined },
): Uploader<StorageAdapter<{ buffer: Buffer }>>;
export function createUploader<S extends StorageAdapter>(options: UploaderOptions<S> & { storage: S }): Uploader<S>;
export function createUploader(options: UploaderOptions = {}): Uploader<StorageAdapter> {
  assertOptions(options, ['storage', 'key', 'onError', 'cleanupRejected', 'onCleanupError'], 'createUploader');
  const { key, onError, cleanupRejected = false, onCleanupError } = options;
  const defaultStorage: StorageAdapter = options.storage ?? memory();
  assertStorage(defaultStorage);
  assertOptionalFunction(key, 'createUploader: key');
  assertOptionalFunction(onError, 'createUploader: onError');
  assertBoolean(cleanupRejected, 'createUploader: cleanupRejected');
  assertOptionalFunction(onCleanupError, 'createUploader: onCleanupError');

  const storageOf = new WeakMap<object, StorageAdapter>();

  const upload = <Files>(
    rules: readonly CompiledRule[],
    route: RouteOptions,
    finish: (received: ReceivedFiles, req: Request) => unknown,
  ): UploadMiddleware<Files> => {
    assertOptions(route, ['maxTotalSize', 'storage', 'cleanupRejected'], 'route options');
    const { maxTotalSize, cleanupRejected: routeCleanup = cleanupRejected } = route;
    if (route.cleanupRejected !== undefined) assertBoolean(route.cleanupRejected, 'cleanupRejected');
    const storage = route.storage ?? defaultStorage;
    assertStorage(storage);
    assertStorable(rules, storage);

    const plan = {
      rules: new Map(rules.map((rule) => [rule.field, rule])),
      storage,
      maxTotalSize: maxTotalSize === undefined ? defaultTotalSize(rules) : parseSize(maxTotalSize, 'maxTotalSize'),
      ...(key && { key }),
    };
    return createMiddleware(
      plan,
      onError,
      (received, req) => {
        for (const file of [...received.values()].flat()) storageOf.set(file, storage);
        return finish(received, req);
      },
      routeCleanup ? { onCleanupError } : undefined,
    );
  };

  return {
    single: (field, rule, route = {}) =>
      upload([compileRule(field, rule, false)], route, (received, req) => {
        const [file] = filesOf(received, field);
        if (file) Object.assign(req, { file });
        return file;
      }),

    array: (field, rule, route = {}) =>
      upload([compileRule(field, rule, true)], route, (received, req) => {
        const files = filesOf(received, field);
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
      return upload(compiled, route, (received, req) => {
        // The same shape multer gives: an array for every field that has files.
        const present = compiled.filter(({ field }) => filesOf(received, field).length > 0);
        Object.assign(req, { files: Object.fromEntries(present.map(({ field }) => [field, filesOf(received, field)])) });
        return Object.fromEntries(
          compiled.map(({ field, multiple }) => {
            const files = filesOf(received, field);
            return [field, multiple ? files : files[0]];
          }),
        );
      });
    },

    async remove(file) {
      const key = typeof file === 'string' ? file : file?.key;
      if (typeof key !== 'string' || key === '') throw new TypeError('remove: a file or key is required');
      const storage = (typeof file === 'object' && storageOf.get(file)) || defaultStorage;
      await storage.remove(key);
    },
  };
}
