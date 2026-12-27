import { randomUUID } from 'crypto';
import { UploadError, UploadErrorDetails } from './errors';

const MAX_KEY_BYTES = 1024; // S3's limit

export const createId = (): string => randomUUID();

const problemWith = (key: unknown): string | undefined => {
  if (typeof key !== 'string' || key === '') return 'it must be a non-empty string';
  if (Buffer.byteLength(key) > MAX_KEY_BYTES) return `it is longer than ${MAX_KEY_BYTES} bytes`;
  if (/[\p{Cc}\p{Surrogate}]/u.test(key)) return 'it contains control or invalid characters';
  if (key.includes('\\')) return 'it contains a backslash';
  if (key.startsWith('/') || /^[a-z]:/i.test(key)) return 'it is an absolute path';
  for (const segment of key.split('/')) {
    if (segment === '') return 'it contains an empty path segment';
    // Covers '.' and '..', and names Windows would silently shorten to them.
    if (/[. ]$/.test(segment)) return 'a path segment ends with a dot or a space';
  }
  return undefined;
};

/** Returns the key if it is safe to use as a relative path in any storage, and throws otherwise. */
export const assertSafeKey = (key: unknown, about: UploadErrorDetails = {}): string => {
  const problem = problemWith(key);
  if (problem) throw new UploadError('INVALID_KEY', { ...about, cause: new TypeError(`Unsafe storage key: ${problem}`) });
  return key as string;
};
