/** Every error code this package can produce, with its HTTP status. */
export const UPLOAD_ERROR_STATUS = {
  FILE_REQUIRED: 400,
  FILE_EMPTY: 400,
  TOO_MANY_FILES: 400,
  UNEXPECTED_FIELD: 400,
  MALFORMED_BODY: 400,
  TEXT_FIELD_LIMIT: 400,
  REQUEST_ABORTED: 400,
  FILE_TOO_LARGE: 413,
  REQUEST_TOO_LARGE: 413,
  NOT_MULTIPART: 415,
  TYPE_NOT_ALLOWED: 415,
  TYPE_MISMATCH: 415,
  INVALID_KEY: 500,
  STORAGE_FAILED: 500,
} as const;

export type UploadErrorCode = keyof typeof UPLOAD_ERROR_STATUS;

const MESSAGES: Record<UploadErrorCode, string> = {
  FILE_REQUIRED: 'A file is required.',
  FILE_EMPTY: 'The file is empty.',
  TOO_MANY_FILES: 'Too many files were uploaded.',
  UNEXPECTED_FIELD: 'A file was sent in an unexpected field.',
  MALFORMED_BODY: 'The upload could not be read.',
  TEXT_FIELD_LIMIT: 'The form has too many text fields, or one is too long.',
  REQUEST_ABORTED: 'The upload was interrupted.',
  FILE_TOO_LARGE: 'The file is too large.',
  REQUEST_TOO_LARGE: 'The upload is too large.',
  NOT_MULTIPART: 'The request must be multipart/form-data.',
  TYPE_NOT_ALLOWED: 'This type of file is not allowed.',
  TYPE_MISMATCH: 'The content of the file does not match its type.',
  INVALID_KEY: 'The file could not be stored.',
  STORAGE_FAILED: 'The file could not be stored.',
};

export interface UploadErrorDetails {
  /** Form field the error relates to. */
  field?: string;
  /** File name sent by the client. Untrusted. */
  filename?: string;
  /** Underlying error. May contain internal details, so do not send it to clients. */
  cause?: unknown;
}

/**
 * The only error type this package passes to `next()`.
 *
 * There is deliberately no `code` property: some Express error handlers use `err.code` as the HTTP
 * status, and a string there makes the handler itself throw.
 */
export class UploadError extends Error {
  readonly errorCode: UploadErrorCode;

  readonly status: number;

  readonly statusCode: number;

  /** Whether the message is safe to show to clients. */
  readonly expose: boolean;

  readonly field?: string;

  readonly filename?: string;

  /** Errors from removing files that were already stored when the upload failed. */
  declare readonly cleanupErrors?: readonly unknown[];

  constructor(errorCode: UploadErrorCode, details: UploadErrorDetails = {}) {
    super(MESSAGES[errorCode], details.cause === undefined ? undefined : { cause: details.cause });
    this.errorCode = errorCode;
    this.status = UPLOAD_ERROR_STATUS[errorCode];
    this.statusCode = this.status;
    this.expose = this.status < 500;
    if (details.field !== undefined) this.field = details.field;
    if (details.filename !== undefined) this.filename = details.filename;
  }

  override get name(): string {
    return 'UploadError';
  }
}

/** Non-enumerable, so serialising the error to a client does not leak storage details. */
export const attachCleanupErrors = (error: UploadError, errors: readonly unknown[]): void => {
  if (errors.length > 0) Object.defineProperty(error, 'cleanupErrors', { value: errors, configurable: true });
};
