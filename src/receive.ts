import { AsyncResource } from 'async_hooks';
import type { Request, Response } from 'express';
import multer from 'multer';
import { Transform, pipeline } from 'stream';
import { UploadError, UploadErrorCode, attachCleanupErrors } from './errors';
import { Gate } from './gate';
import { assertSafeKey, createId } from './key';
import type { CompiledRule, FileMeta, KeyFn } from './rules';
import type { StorageAdapter } from './storage/adapter';
import { ResolvedType, resolveType } from './types/resolve';

export interface UploadPlan {
  readonly rules: ReadonlyMap<string, CompiledRule>;
  readonly storage: StorageAdapter;
  readonly key?: KeyFn;
  readonly maxTotalSize: number;
}

export type StoredFile = FileMeta & { size: number; key: string };
export type ReceivedFiles = ReadonlyMap<string, readonly StoredFile[]>;

/** All text fields together. They are held in memory, so this does not grow with the size of the files. */
const MAX_TEXT_BYTES = 1024 ** 2;
const TEXT_LIMITS = {
  fields: 1000,
  fieldSize: MAX_TEXT_BYTES,
  fieldNameSize: 100,
  // Kept low, because a few short names could otherwise describe a structure of many megabytes.
  fieldNestingDepth: 5,
  fieldArrayIndexLimit: 100,
  headerPairs: 50,
};
/** How long a failed upload waits for storage to stop before reporting the error. */
const STOP_MS = 5000;

const fromParser = (error: unknown): UploadError => {
  const { code, field } = error as { code?: unknown; field?: string };
  const isLimit = typeof code === 'string' && code.startsWith('LIMIT_');
  const errorCode: UploadErrorCode = isLimit ? 'TEXT_FIELD_LIMIT' : 'MALFORMED_BODY';
  return new UploadError(errorCode, { cause: error, ...(field !== undefined && { field }) });
};

const waitFor = async (tasks: Iterable<Promise<unknown>>): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, STOP_MS);
  });
  await Promise.race([Promise.all(tasks), timeout]);
  clearTimeout(timer);
};

/** Parses a multipart request and stores its files. If anything fails, no file is left in storage. */
export const receiveFiles = async (
  req: Request,
  res: Response,
  plan: UploadPlan,
  onBytes: (length: number) => void,
): Promise<ReceivedFiles> => {
  if (req.readableDidRead) {
    const cause = new Error('The request body was already read. Is another body parser or upload running first?');
    throw new UploadError('MALFORMED_BODY', { cause });
  }
  // The client can leave while earlier middleware is still working. No event would tell us about it now.
  if (req.destroyed || res.destroyed) throw new UploadError('REQUEST_ABORTED');

  const { rules, storage } = plan;
  const received = new Map([...rules.keys()].map((field) => [field, [] as StoredFile[]]));
  const controller = new AbortController();
  const { signal } = controller;
  const tasks: Promise<void>[] = [];
  const storedKeys: string[] = [];
  const cleanupErrors: unknown[] = [];

  const removeStored = async (key: string): Promise<void> => {
    try {
      await storage.remove(key);
    } catch (error) {
      cleanupErrors.push(error);
    }
  };

  const chooseKey = async (rule: CompiledRule, file: FileMeta): Promise<string> => {
    const id = createId();
    const keyFn = rule.key ?? plan.key;
    const about = { field: file.fieldname, filename: file.originalname };
    if (!keyFn) return assertSafeKey(`${id}${file.extension}`, about);

    let key: unknown;
    try {
      key = await keyFn({ req, file: { ...file }, id });
    } catch (error) {
      // The app's own errors are passed on as they are. Anything else, such as 'route', could make Express skip the failure.
      throw error instanceof Error ? error : new UploadError('INVALID_KEY', { ...about, cause: error });
    }
    return assertSafeKey(key, about);
  };

  const store = async (meta: FileMeta, key: string, gate: Gate<ResolvedType>, maxSize: number): Promise<StoredFile> => {
    const about = { field: meta.fieldname, filename: meta.originalname };

    let result: { key: string };
    try {
      result = await storage.store({ ...meta, stream: gate, key, maxSize }, { req, signal });
    } catch (error) {
      if (gate.errored instanceof UploadError) throw gate.errored;
      throw error instanceof UploadError ? error : new UploadError('STORAGE_FAILED', { ...about, cause: error });
    }

    // A storage may choose its own key, such as a database ID.
    const storedKey = typeof result?.key === 'string' && result.key !== '' ? result.key : key;
    if (signal.aborted || !gate.readableEnded) {
      await removeStored(storedKey);
      const cause = new Error(`The ${storage.name} storage finished before reading the whole file`);
      throw new UploadError('STORAGE_FAILED', { ...about, cause });
    }
    storedKeys.push(storedKey);
    return { ...result, ...meta, size: gate.received, key: storedKey };
  };

  const receive = async (part: Express.Multer.File, fail: (error: unknown) => void): Promise<void> => {
    const { fieldname, originalname, mimetype: clientMimetype } = part;
    const about = { field: fieldname, filename: originalname };
    const rule = rules.get(fieldname);
    const files = received.get(fieldname);
    if (!rule || !files) throw new UploadError('UNEXPECTED_FIELD', about);
    if (files.length >= rule.maxFiles) throw new UploadError('TOO_MANY_FILES', about);
    // Reserves the place now, so files stay in the order they were sent.
    const index = files.push(undefined as never) - 1;

    const gate = new Gate(rule.maxSize, about, (head) => {
      if (head.length === 0 && !rule.allowEmpty) throw new UploadError('FILE_EMPTY', about);
      const resolution = resolveType(head, { filename: originalname, mimetype: clientMimetype }, rule.accept);
      if (!resolution.ok) throw new UploadError(resolution.code, about);
      return resolution.type;
    });
    // Fail the request now, not once storage has noticed: the client could send much more in the meantime.
    gate.once('error', (error) => {
      if (error instanceof UploadError) fail(error);
    });
    part.stream.once('error', (error) => {
      // If the gate is closed, the problem started on our side of it.
      if (!gate.destroyed) fail(new UploadError('MALFORMED_BODY', { ...about, cause: error }));
    });
    pipeline(part.stream, gate, () => {});

    const meta: FileMeta = { fieldname, originalname, clientMimetype, ...(await gate.opened) };
    const key = await chooseKey(rule, meta);
    if (gate.errored) throw gate.errored;
    files[index] = await store(meta, key, gate, rule.maxSize);
  };

  let onClose: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let total = 0;
      let text = 0;
      let parsing = false;

      // multer reads the rest of a rejected request before reporting the error. It gets this stream in
      // place of the real request, so that we decide when to stop.
      const body = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          total += chunk.length;
          onBytes(chunk.length);
          if (total <= plan.maxTotalSize) return done(null, chunk);
          fail(new UploadError('REQUEST_TOO_LARGE'));
          return done();
        },
      });

      const fail = (error: unknown): void => {
        if (signal.aborted) return;
        controller.abort(error);
        reject(error);
        req.unpipe(body);
        body.destroy();
      };

      onClose = () => fail(new UploadError('REQUEST_ABORTED'));
      res.once('close', onClose);

      // Parser events lose the caller's AsyncLocalStorage context, which key functions and adapters may use.
      const start = AsyncResource.bind((part: Express.Multer.File) => receive(part, fail));
      const parse = multer({
        storage: {
          _handleFile(_req, part, done) {
            tasks.push(
              start(part).then(
                () => done(null, {}),
                (error: unknown) => {
                  fail(error);
                  done(new Error('Upload failed'));
                },
              ),
            );
          },
          // Stored files are removed below, whichever way the upload failed.
          _removeFile: (_req, _file, done) => done(null),
        },
        limits: TEXT_LIMITS,
        defParamCharset: 'utf8',
        streamHandler(_req: unknown, parser: NodeJS.WritableStream) {
          parsing = true;
          parser.on('field', (_name: string, value: string) => {
            text += Buffer.byteLength(value);
            if (text > MAX_TEXT_BYTES) fail(new UploadError('TEXT_FIELD_LIMIT'));
          });
          body.pipe(parser);
        },
      } as multer.Options).any();

      const headers = { 'content-type': req.headers['content-type'], 'transfer-encoding': 'chunked' };
      const standIn = Object.assign(body, { headers }) as unknown as Request;
      parse(standIn, res, (error?: unknown) => {
        if (error) return fail(fromParser(error));
        // multer skips a request whose Content-Type it cannot read, as if there was nothing to do.
        if (!parsing) return fail(new UploadError('MALFORMED_BODY', { cause: new Error('Invalid Content-Type header') }));
        return resolve();
      });
      req.body = standIn.body;
      req.pipe(body);
    });

    for (const rule of rules.values()) {
      if (!rule.optional && received.get(rule.field)?.length === 0) {
        throw new UploadError('FILE_REQUIRED', { field: rule.field });
      }
    }
    return received;
  } catch (error) {
    controller.abort(error);
    await waitFor(tasks);
    await Promise.all(storedKeys.map(removeStored));
    if (error instanceof UploadError) attachCleanupErrors(error, cleanupErrors);
    throw error;
  } finally {
    if (onClose) res.off('close', onClose);
  }
};
