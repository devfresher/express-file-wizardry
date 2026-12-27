import { randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { pipeline } from 'stream';
import { UploadError, UploadErrorDetails, attachCleanupErrors } from '../errors';
import { resolveType } from '../file-types/resolve';
import type { CompiledRule, FileMeta } from '../rules/types';
import { assertSafeKey } from '../utils/key';
import { Gate } from './gate';
import { parseMultipart } from './parser';
import type { ReceivedFiles, StoredFile, UploadPlan } from './types';

/** How long a failed upload waits for storage to stop before reporting the error. */
const STOP_MS = 5000;

const detailsOf = (file: Pick<FileMeta, 'fieldname' | 'originalname'>): UploadErrorDetails => ({
  field: file.fieldname,
  filename: file.originalname,
});

const assertUnread = (req: Request, res: Response): void => {
  if (req.readableDidRead) {
    const cause = new Error('The request body was already read. Is another body parser or upload running first?');
    throw new UploadError('MALFORMED_BODY', { cause });
  }
  // The client can leave while earlier middleware is working, and no event would say so now.
  if (req.destroyed || res.destroyed) throw new UploadError('REQUEST_ABORTED');
};

/** Receives the files of one request. If anything fails, no file is left in storage. */
export class UploadSession {
  private readonly controller = new AbortController();
  private readonly files: ReadonlyMap<string, StoredFile[]>;
  private readonly tasks: Promise<void>[] = [];
  private readonly storedKeys: string[] = [];
  private readonly cleanupErrors: unknown[] = [];

  constructor(
    private readonly req: Request,
    private readonly res: Response,
    private readonly plan: UploadPlan,
  ) {
    this.files = new Map([...plan.rules.keys()].map((field) => [field, []]));
  }

  async receive(onBytes: (length: number) => void): Promise<ReceivedFiles> {
    const { req, res, controller } = this;
    assertUnread(req, res);

    const onClose = (): void => controller.abort(new UploadError('REQUEST_ABORTED'));
    res.once('close', onClose);
    try {
      await parseMultipart(req, res, {
        maxTotalSize: this.plan.maxTotalSize,
        controller,
        onBytes,
        onFile: (part) => this.track(this.receiveFile(part)),
      });
      this.assertComplete();
      return this.files;
    } catch (error) {
      controller.abort(error);
      await this.cleanUp();
      if (error instanceof UploadError) attachCleanupErrors(error, this.cleanupErrors);
      throw error;
    } finally {
      res.off('close', onClose);
    }
  }

  private track(file: Promise<void>): Promise<void> {
    const task = file.catch((error: unknown) => {
      this.controller.abort(error);
      throw error;
    });
    this.tasks.push(task);
    return task;
  }

  private async receiveFile(part: Express.Multer.File): Promise<void> {
    const { fieldname, originalname, mimetype: clientMimetype } = part;
    const rule = this.plan.rules.get(fieldname);
    const files = this.files.get(fieldname);
    if (!rule || !files) throw new UploadError('UNEXPECTED_FIELD', detailsOf(part));
    if (files.length >= rule.maxFiles) throw new UploadError('TOO_MANY_FILES', detailsOf(part));
    // Reserves the place now, so files stay in the order they were sent.
    const index = files.push(undefined as never) - 1;

    const gate = this.openGate(part, rule);
    const meta: FileMeta = { fieldname, originalname, clientMimetype, ...(await gate.opened) };
    const key = await this.chooseKey(rule, meta);
    if (gate.errored) throw gate.errored;
    files[index] = await this.store(meta, key, gate, rule.maxSize);
  }

  private openGate(part: Express.Multer.File, rule: CompiledRule): Gate {
    const details = detailsOf(part);
    const gate = new Gate(rule.maxSize, details, (head) => {
      if (head.length === 0 && !rule.allowEmpty) throw new UploadError('FILE_EMPTY', details);
      const resolution = resolveType(head, { filename: part.originalname, mimetype: part.mimetype }, rule.accept);
      if (!resolution.ok) throw new UploadError(resolution.code, details);
      return resolution.type;
    });
    // Fail now, not once storage has noticed: the client could send much more in the meantime.
    gate.once('error', (error) => {
      if (error instanceof UploadError) this.controller.abort(error);
    });
    part.stream.once('error', (cause) => {
      // If the gate is closed, the problem started on our side of it.
      if (!gate.destroyed) this.controller.abort(new UploadError('MALFORMED_BODY', { ...details, cause }));
    });
    return pipeline(part.stream, gate, () => {});
  }

  private async chooseKey(rule: CompiledRule, file: FileMeta): Promise<string> {
    const id = randomUUID();
    const keyFn = rule.key ?? this.plan.key;
    if (!keyFn) return assertSafeKey(`${id}${file.extension}`, detailsOf(file));

    let key: unknown;
    try {
      key = await keyFn({ req: this.req, file: { ...file }, id });
    } catch (error) {
      // The app's own errors are passed on. Anything else, such as 'route', could make Express skip the failure.
      throw error instanceof Error ? error : new UploadError('INVALID_KEY', { ...detailsOf(file), cause: error });
    }
    return assertSafeKey(key, detailsOf(file));
  }

  private async store(meta: FileMeta, key: string, gate: Gate, maxSize: number): Promise<StoredFile> {
    const { storage } = this.plan;
    const { signal } = this.controller;

    let result: { key: string };
    try {
      result = await storage.store({ ...meta, stream: gate, key, maxSize }, { req: this.req, signal });
    } catch (error) {
      if (gate.errored instanceof UploadError) throw gate.errored;
      throw error instanceof UploadError ? error : new UploadError('STORAGE_FAILED', { ...detailsOf(meta), cause: error });
    }

    // A storage may choose its own key, such as a database ID.
    const storedKey = typeof result?.key === 'string' && result.key !== '' ? result.key : key;
    if (signal.aborted || !gate.readableEnded) {
      await this.removeStored(storedKey);
      const cause = new Error(`The ${storage.name} storage finished before reading the whole file`);
      throw new UploadError('STORAGE_FAILED', { ...detailsOf(meta), cause });
    }
    this.storedKeys.push(storedKey);
    return { ...result, ...meta, size: gate.received, key: storedKey };
  }

  private assertComplete(): void {
    for (const { field, optional } of this.plan.rules.values()) {
      if (!optional && this.files.get(field)?.length === 0) throw new UploadError('FILE_REQUIRED', { field });
    }
  }

  private async cleanUp(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, STOP_MS);
    });
    await Promise.race([Promise.allSettled(this.tasks), timeout]);
    clearTimeout(timer);
    await Promise.all(this.storedKeys.map((key) => this.removeStored(key)));
  }

  private async removeStored(key: string): Promise<void> {
    try {
      await this.plan.storage.remove(key);
    } catch (error) {
      this.cleanupErrors.push(error);
    }
  }
}
