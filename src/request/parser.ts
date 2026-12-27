import { AsyncResource } from 'async_hooks';
import type { Request, Response } from 'express';
import multer from 'multer';
import { Transform } from 'stream';
import { MAX_TEXT_BYTES } from '../constants';
import { UploadError } from '../errors';

const TEXT_LIMITS = {
  fields: 1000,
  fieldSize: MAX_TEXT_BYTES,
  fieldNameSize: 100,
  // Kept low, because a few short names could otherwise describe a structure of many megabytes.
  fieldNestingDepth: 5,
  fieldArrayIndexLimit: 100,
  headerPairs: 50,
};

export interface ParserOptions {
  readonly maxTotalSize: number;
  /** Shared with the session: whichever side fails first aborts it, which stops both. */
  readonly controller: AbortController;
  readonly onBytes: (length: number) => void;
  readonly onFile: (part: Express.Multer.File) => Promise<void>;
}

const toUploadError = (error: unknown): UploadError => {
  const { code, field } = error as { code?: unknown; field?: string };
  const isLimit = typeof code === 'string' && code.startsWith('LIMIT_');
  return new UploadError(isLimit ? 'TEXT_FIELD_LIMIT' : 'MALFORMED_BODY', { cause: error, field });
};

/** Fills `req.body` and passes on the files. Resolves once every file is handled. */
export const parseMultipart = (
  req: Request,
  res: Response,
  { maxTotalSize, controller, onBytes, onFile }: ParserOptions,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const { signal } = controller;
    let totalBytes = 0;
    let textBytes = 0;
    let started = false;

    // multer reads the rest of a rejected request before reporting the error. It gets this stream in
    // place of the real request, so that we decide when to stop.
    const body = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        totalBytes += chunk.length;
        onBytes(chunk.length);
        if (totalBytes <= maxTotalSize) return done(null, chunk);
        controller.abort(new UploadError('REQUEST_TOO_LARGE'));
        return done();
      },
    });
    const headers = { 'content-type': req.headers['content-type'], 'transfer-encoding': 'chunked' };
    const standIn = Object.assign(body, { headers }) as unknown as Request;

    const stop = (): void => {
      reject(signal.reason as Error);
      req.unpipe(body);
      body.destroy();
    };
    signal.addEventListener('abort', stop, { once: true });

    // Parser events lose the caller's AsyncLocalStorage context, which key functions and adapters may use.
    const handleFile = AsyncResource.bind(onFile);
    const parse = multer({
      storage: {
        _handleFile: (_req, part, done) => void handleFile(part).then(() => done(null, {}), done),
        _removeFile: (_req, _file, done) => done(null),
      },
      limits: TEXT_LIMITS,
      defParamCharset: 'utf8',
      streamHandler(_req: unknown, parser: NodeJS.WritableStream) {
        started = true;
        parser.on('field', (_name: string, value: string) => {
          textBytes += Buffer.byteLength(value);
          if (textBytes > MAX_TEXT_BYTES) controller.abort(new UploadError('TEXT_FIELD_LIMIT'));
        });
        body.pipe(parser);
      },
    } as multer.Options).any();

    parse(standIn, res, (error?: unknown) => {
      if (error) return controller.abort(toUploadError(error));
      // multer skips a request whose Content-Type it cannot read, as if there was nothing to do.
      if (!started) {
        const cause = new Error('Invalid Content-Type header');
        return controller.abort(new UploadError('MALFORMED_BODY', { cause }));
      }
      signal.removeEventListener('abort', stop);
      return resolve();
    });
    req.body = standIn.body;
    req.pipe(body);
  });
