import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { type StorageAdapter, createUploader, disk } from '../dist/index.js';
import { SIGNED } from './fixtures.mts';
import { form } from './server.mts';

const png = SIGNED.png as Buffer;
const expressMajor = Number(
  (await import('express/package.json', { with: { type: 'json' } })).default.version.split('.')[0],
);

const stored = async (directory: string): Promise<string[]> => {
  try {
    return await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
};

const waitFor = async (directory: string, count: number): Promise<void> => {
  const deadline = Date.now() + 5000;
  while ((await stored(directory)).length !== count) {
    if (Date.now() > deadline) throw new Error(`Expected ${count} stored files`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const withDisk = async (t: { after: (fn: () => Promise<void>) => void }) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'efw-cleanup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
};

const listen = async (t: { after: (fn: () => void) => void }, middleware: RequestHandler, handler: RequestHandler) => {
  const app = express();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  app.post('/', middleware, handler);
  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error.status ?? 500).json({ error: error.message });
  };
  app.use(onError);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${port}/`, port };
};

const send = (url: string) => fetch(url, { method: 'POST', body: form(['file', png, 'a.png']) });

describe('cleanupRejected', () => {
  it('is off by default, so a rejected response keeps the file', async (t) => {
    const directory = await withDisk(t);
    const upload = createUploader({ storage: disk({ directory }) }).single('file', { accept: 'image' });
    const app = await listen(t, upload, (_req, res) => {
      res.status(400).json({ error: 'no' });
    });
    assert.equal((await send(app.url)).status, 400);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal((await stored(directory)).length, 1);
  });

  it('removes the file when the handler rejects the request', async (t) => {
    const directory = await withDisk(t);
    const upload = createUploader({ storage: disk({ directory }), cleanupRejected: true }).single('file', {
      accept: 'image',
    });
    const app = await listen(t, upload, (_req, res) => {
      res.status(400).json({ error: 'no' });
    });
    assert.equal((await send(app.url)).status, 400);
    await waitFor(directory, 0);
  });

  it('removes the file when the handler throws or calls next with an error', async (t) => {
    for (const handler of [
      () => {
        throw Object.assign(new Error('no'), { status: 422 });
      },
      (_req: unknown, _res: unknown, next: (error: unknown) => void) =>
        next(Object.assign(new Error('no'), { status: 422 })),
    ] as RequestHandler[]) {
      const directory = await withDisk(t);
      const upload = createUploader({ storage: disk({ directory }), cleanupRejected: true }).single('file', {
        accept: 'image',
      });
      const app = await listen(t, upload, handler);
      assert.equal((await send(app.url)).status, 422);
      await waitFor(directory, 0);
    }
  });

  it('keeps the file for a successful or redirect response', async (t) => {
    for (const status of [201, 302]) {
      const directory = await withDisk(t);
      const upload = createUploader({ storage: disk({ directory }), cleanupRejected: true }).single('file', {
        accept: 'image',
      });
      const app = await listen(t, upload, (_req, res) => {
        res.status(status).end();
      });
      assert.equal((await send(app.url)).status, status);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal((await stored(directory)).length, 1);
    }
  });

  it('keeps the file when the client disconnects before the response finishes', async (t) => {
    const directory = await withDisk(t);
    const upload = createUploader({ storage: disk({ directory }), cleanupRejected: true }).single('file', {
      accept: 'image',
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = await listen(t, upload, async () => {
      await held;
    });
    const controller = new AbortController();
    const pending = fetch(app.url, { method: 'POST', body: form(['file', png, 'a.png']), signal: controller.signal });
    await waitFor(directory, 1);
    controller.abort();
    await pending.catch(() => undefined);
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal((await stored(directory)).length, 1);
  });

  it('follows Express when an async handler rejects', async (t) => {
    const directory = await withDisk(t);
    if (expressMajor >= 5) {
      const upload = createUploader({ storage: disk({ directory }), cleanupRejected: true }).single('file', {
        accept: 'image',
      });
      const app = await listen(t, upload, async () => {
        throw Object.assign(new Error('later'), { status: 409 });
      });
      assert.equal((await send(app.url)).status, 409);
      await waitFor(directory, 0);
      return;
    }

    // Express 4 does not catch a rejected async handler, and node:test treats that rejection as a failure.
    const script = `
      import express from 'express';
      import { createUploader, disk } from ${JSON.stringify(path.resolve('dist/index.js'))};
      const app = express();
      const upload = createUploader({ storage: disk({ directory: ${JSON.stringify(directory)} }), cleanupRejected: true }).single('file', { accept: 'image' });
      process.on('unhandledRejection', () => {});
      app.post('/', upload, async () => { throw new Error('later'); });
      const server = app.listen(0, '127.0.0.1', async () => {
        const body = new FormData();
        body.append('file', new Blob([Buffer.from(${JSON.stringify(png.toString('base64'))}, 'base64')]), 'a.png');
        await fetch('http://127.0.0.1:' + server.address().port + '/', { method: 'POST', body, signal: AbortSignal.timeout(200) }).catch(() => {});
        setTimeout(() => process.exit(0), 50);
      });
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore' });
    const code = await new Promise((resolve) => child.on('exit', resolve));
    assert.equal(code, 0);
    assert.equal((await stored(directory)).length, 1);
  });

  it('lets a route turn cleanup on or off', async (t) => {
    const kept = await withDisk(t);
    const removed = await withDisk(t);
    const upload = createUploader({ storage: disk({ directory: kept }), cleanupRejected: true });
    const stays = upload.single('file', { accept: 'image' }, { cleanupRejected: false, storage: disk({ directory: kept }) });
    const goes = createUploader({ storage: disk({ directory: removed }) }).single(
      'file',
      { accept: 'image' },
      { cleanupRejected: true },
    );
    const keepApp = await listen(t, stays, (_req, res) => {
      res.status(400).end();
    });
    const removeApp = await listen(t, goes, (_req, res) => {
      res.status(400).end();
    });
    assert.equal((await send(keepApp.url)).status, 400);
    assert.equal((await send(removeApp.url)).status, 400);
    await waitFor(removed, 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal((await stored(kept)).length, 1);
  });

  it('reports a failed removal without changing the response', async (t) => {
    const directory = await withDisk(t);
    const reported: unknown[][] = [];
    const storage: StorageAdapter<{ path: string }> = {
      ...disk({ directory }),
      async remove() {
        throw new Error('cannot delete');
      },
    };
    const upload = createUploader({
      storage,
      cleanupRejected: true,
      onCleanupError: (errors) => {
        reported.push([...errors]);
      },
    }).single('file', { accept: 'image' });
    const app = await listen(t, upload, (_req, res) => {
      res.status(409).json({ error: 'no' });
    });
    assert.equal((await send(app.url)).status, 409);
    const deadline = Date.now() + 5000;
    while (reported.length === 0) {
      if (Date.now() > deadline) throw new Error('cleanup failure was not reported');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.match(String(reported[0]?.[0]), /cannot delete/);
    assert.equal((await stored(directory)).length, 1);
  });

  it('rejects a cleanup option it does not understand', () => {
    assert.throws(() => createUploader({ cleanupRejected: 'yes' as never }), /cleanupRejected must be true or false/);
    assert.throws(() => createUploader({ onCleanupError: 'log' as never }), /onCleanupError must be a function/);
    const upload = createUploader();
    assert.throws(
      () => upload.single('file', { accept: 'image' }, { cleanupRejected: 1 as never }),
      /cleanupRejected must be true or false/,
    );
  });
});
