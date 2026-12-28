import type { Request, Response } from 'express';
import type { IncomingMessage, ServerResponse } from 'http';
import { UploadError } from '../errors';
import { discardBody } from '../request/discard';
import { UploadSession } from '../request/session';
import type { ReceivedFiles, UploadPlan } from '../request/types';
import type { UploadMiddleware, UploaderOptions } from './types';

const MULTIPART = /^multipart\/form-data\s*(?:;|$)/i;

/** Only an object is a usable error. Express treats nothing as success, and 'route' as "skip this route". */
const isUsableError = (value: unknown): boolean => typeof value === 'object' && value !== null;

const toAppError = async (error: unknown, req: Request, onError: UploaderOptions['onError']): Promise<unknown> => {
  if (!(error instanceof UploadError) || !onError) return error;
  try {
    const replacement = await onError(error, req);
    return isUsableError(replacement) ? replacement : error;
  } catch (thrown) {
    return isUsableError(thrown) ? thrown : error;
  }
};

const receiveUpload = async (
  req: Request,
  res: Response,
  plan: UploadPlan,
  onBytes: (length: number) => void,
): Promise<ReceivedFiles> => {
  if (!MULTIPART.test(req.headers['content-type'] ?? '')) {
    if ([...plan.rules.values()].every((rule) => rule.optional)) return new Map();
    throw new UploadError('NOT_MULTIPART');
  }
  if (Number(req.headers['content-length']) > plan.maxTotalSize) throw new UploadError('REQUEST_TOO_LARGE');
  return new UploadSession(req, res, plan).receive(onBytes);
};

export const createMiddleware = <Files>(
  plan: UploadPlan,
  onError: UploaderOptions['onError'],
  finish: (received: ReceivedFiles, req: Request) => unknown,
  cleanup?: Pick<UploaderOptions, 'onCleanupError'>,
): UploadMiddleware<Files> => {
  const results = new WeakMap<IncomingMessage, unknown>();

  const removeStored = async (req: Request, keys: readonly string[]): Promise<void> => {
    const settled = await Promise.allSettled(keys.map((key) => plan.storage.remove(key)));
    const errors = settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
    if (errors.length === 0 || !cleanup?.onCleanupError) return;
    try {
      await cleanup.onCleanupError(errors, req);
    } catch {
      // The response has already been sent, so a failing callback must not become an unhandled rejection.
    }
  };

  const middleware = (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void): void => {
    const [req, res] = [request as Request, response as Response];
    let bytes = 0;
    const count = (length: number): void => {
      bytes += length;
    };
    void receiveUpload(req, res, plan, count).then(
      (received) => {
        results.set(req, finish(received, req));
        if (cleanup) {
          const keys = [...received.values()].flat().map((file) => file.key);
          // `finish` means the response was sent. A disconnect closes the response without finishing it.
          res.once('finish', () => {
            if (res.statusCode >= 400) void removeStored(req, keys);
          });
        }
        next();
      },
      async (error: unknown) => {
        discardBody(req, res, plan.maxTotalSize - bytes);
        next(await toAppError(error, req, onError));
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
