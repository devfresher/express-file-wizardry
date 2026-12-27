import { UploadError, UploadErrorDetails } from '../errors';

const MAX_KEY_BYTES = 1024; // S3's limit

const problemWith = (key: unknown): string | undefined => {
  if (typeof key !== 'string' || key === '') return 'it must be a non-empty string';
  if (Buffer.byteLength(key) > MAX_KEY_BYTES) return `it is longer than ${MAX_KEY_BYTES} bytes`;
  if (/[\p{Cc}\p{Surrogate}]/u.test(key)) return 'it contains control or invalid characters';
  if (key.includes('\\')) return 'it contains a backslash';
  if (key.startsWith('/') || /^[a-z]:/i.test(key)) return 'it is an absolute path';
  const segments = key.split('/');
  if (segments.includes('')) return 'it contains an empty path segment';
  // Covers '.' and '..', and names Windows would shorten to them.
  if (segments.some((segment) => /[. ]$/.test(segment))) return 'a path segment ends with a dot or a space';
  return undefined;
};

export const assertSafeKey = (key: unknown, details: UploadErrorDetails = {}): string => {
  const problem = problemWith(key);
  if (problem) throw new UploadError('INVALID_KEY', { ...details, cause: new TypeError(`Unsafe storage key: ${problem}`) });
  return key as string;
};
