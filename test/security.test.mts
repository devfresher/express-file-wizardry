import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, describe, it } from 'node:test';
import type { RequestHandler } from 'express';
import { type StorageAdapter, UploadError, createUploader, disk, memory } from '../dist/index.js';
import { RISKY, SIGNED, exe } from './fixtures.mts';
import { BOUNDARY, MULTIPART, fileHeader, form, onlyError, post, raw, serve, until } from './server.mts';

const png = SIGNED.png as Buffer;
const MB = 1024 ** 2;

const folder = (t: TestContext) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'uploads-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
};
const filesIn = (directory: string) =>
  fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => entry.name);

/** Records what storage was asked to do. */
const spy = (inner: StorageAdapter = memory()) => {
  const calls = { stored: [] as string[], finished: [] as string[], removed: [] as string[] };
  const storage: StorageAdapter = {
    name: 'spy',
    async store(file, context) {
      calls.stored.push(file.key);
      const stored = await inner.store(file, context);
      calls.finished.push(file.key);
      return stored;
    },
    async remove(key) {
      calls.removed.push(key);
      await inner.remove(key);
    },
  };
  return { calls, storage };
};

describe('untrusted files', () => {
  it('never reach storage when their content is not allowed', async (t) => {
    const { calls, storage } = spy();
    const app = await serve(t, createUploader({ storage }).single('a', { accept: ['image', 'document'] }));
    for (const content of [exe, ...Object.values(RISKY)]) {
      assert.equal((await post(app.url, form(['a', content, 'photo.png', 'image/png']))).status, 415);
      assert.equal(
        (await post(app.url, form(['a', Buffer.concat([content, Buffer.alloc(100_000)]), 'photo.png', 'image/png']))).status,
        415,
      );
    }
    assert.deepEqual(calls.stored, []);
    assert.equal(app.handled, 0);
  });

  it('are judged the same however the bytes are split up', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: 'image' }));
    for (const [content, status] of [
      [png, 200],
      [exe, 415],
    ] as const) {
      const body = raw([fileHeader('a', 'a.png'), content]);
      const received = await new Promise<number | undefined>((resolve, reject) => {
        const request = http.request(app.url, { method: 'POST', headers: { 'content-type': MULTIPART } }, (response) => {
          response.resume();
          resolve(response.statusCode);
        });
        request.on('error', reject);
        void (async () => {
          for (const byte of body) {
            request.write(Buffer.from([byte]));
            if (byte % 16 === 0) await new Promise(setImmediate);
          }
          request.end();
        })();
      });
      assert.equal(received, status);
    }
  });

  it('leave nothing behind when a later file fails', async (t) => {
    const directory = folder(t);
    const { calls, storage } = spy(disk({ directory }));
    const upload = createUploader({ storage });
    const app = await serve(
      t,
      upload.fields({ a: { accept: 'image', maxFiles: 5 }, b: { accept: 'pdf', optional: true }, c: { accept: 'pdf' } }),
    );
    const good: [string, Buffer, string] = ['a', Buffer.concat([png, Buffer.alloc(200_000)]), 'a.png'];
    for (const bad of [
      ['b', exe, 'b.pdf'],
      ['x', png, 'x.png'],
      ['text', 'c is missing'],
    ] as [string, Buffer | string, string?][]) {
      calls.finished.length = 0;
      calls.removed.length = 0;
      assert.ok((await post(app.url, form(good, good, bad))).status >= 400);
      assert.deepEqual(filesIn(directory), []);
      assert.deepEqual([...calls.removed].sort(), [...calls.finished].sort());
    }
    assert.equal(app.handled, 0);
  });
});

describe('storage that finishes after the upload failed', () => {
  it('still has its file removed, before the error is reported', async (t) => {
    const inner = memory();
    const { calls, storage } = spy({
      ...inner,
      async store(file, context) {
        const stored = await inner.store(file, context);
        await new Promise((resolve) => setTimeout(resolve, 80));
        return stored;
      },
    });
    const app = await serve(t, createUploader({ storage }).fields({ a: { accept: 'image' }, b: { accept: 'pdf' } }));
    assert.equal((await post(app.url, form(['a', png, 'a.png'], ['b', exe, 'b.pdf']))).status, 415);
    assert.equal(calls.finished.length, 1);
    assert.deepEqual(calls.removed, calls.finished);
  });
});

describe('paths', () => {
  it('rejects keys that leave the directory', async (t) => {
    const directory = folder(t);
    const app = await serve(
      t,
      createUploader({ storage: disk({ directory: path.join(directory, 'in') }), key: ({ req }) => req.body.key }).single(
        'a',
        { accept: 'image' },
      ),
    );
    for (const key of ['../x', '/tmp/x', 'a/../../x', '..\\x', 'C:/x', 'x\0.png', '', '.', 'x/']) {
      assert.deepEqual(
        (await post(app.url, form(['key', key], ['a', png, 'a.png']))).body,
        { code: 'INVALID_KEY', field: 'a', message: 'The file could not be stored.' },
        key,
      );
    }
    assert.deepEqual(filesIn(directory), []);
  });

  it('ignores the path in the client file name', async (t) => {
    const directory = folder(t);
    const route = createUploader({ storage: disk({ directory }) }).single('a', { accept: 'image' });
    const app = await serve(t, route, (req) => route.get(req).originalname);
    assert.equal(
      (await post(app.url, raw([fileHeader('a', '../../evil.sh'), png]), { 'content-type': MULTIPART })).body,
      'evil.sh',
    );
    assert.match(filesIn(directory)[0] as string, /^[\da-f-]{36}\.png$/);
  });
});

describe('disk', () => {
  it('stores privately, never overwrites, and removes', async (t) => {
    const directory = path.join(folder(t), 'new', 'nested');
    const upload = createUploader({ storage: disk({ directory }), key: () => 'sub/fixed.png' });
    const route = upload.single('a', { accept: 'image' });
    const app = await serve(t, route, (req) => route.get(req).path);
    const first = await post(app.url, form(['a', png, 'a.png']));
    assert.equal(first.body, path.join(directory, 'sub/fixed.png'));
    assert.ok(fs.readFileSync(first.body).equals(png));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(first.body).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.dirname(first.body)).mode & 0o777, 0o700);
    }

    const second = await post(app.url, form(['a', Buffer.concat([png, png]), 'a.png']));
    assert.equal(second.body.code, 'STORAGE_FAILED');
    assert.ok(fs.readFileSync(first.body).equals(png), 'the first file is untouched');

    await upload.remove('sub/fixed.png');
    assert.equal(fs.existsSync(first.body), false);
    await upload.remove('sub/fixed.png');
    await upload.remove('never/existed.png');
    await assert.rejects(upload.remove('../outside'), UploadError);
  });

  it('does not follow symbolic links out of the directory', { skip: process.platform === 'win32' }, async (t) => {
    const [directory, outside] = [folder(t), folder(t)];
    fs.symlinkSync(outside, path.join(directory, 'link'));
    fs.writeFileSync(path.join(outside, 'keep'), 'x');
    const upload = createUploader({ storage: disk({ directory }), key: () => 'link/x.png' });
    const app = await serve(t, upload.single('a', { accept: 'image' }));
    assert.equal((await post(app.url, form(['a', png, 'a.png']))).status, 500);
    await assert.rejects(upload.remove('link/keep'));
    assert.deepEqual(filesIn(outside), ['keep']);

    const deep = createUploader({ storage: disk({ directory }), key: () => 'link/made/by/upload/x.png' });
    const deepApp = await serve(t, deep.single('a', { accept: 'image' }));
    assert.equal((await post(deepApp.url, form(['a', png, 'a.png']))).status, 500);
    assert.deepEqual(fs.readdirSync(outside), ['keep'], 'no folders are created outside either');
  });

  it('needs a directory', () => {
    for (const options of [undefined, {}, { directory: '' }])
      assert.throws(() => disk(options as never), /directory is required/);
  });
});

describe('denial of service', () => {
  /** Sends an endless upload that never declares its length. */
  const flood = (port: number, content: Buffer) =>
    new Promise<{ response: string; sent: number }>((resolve) => {
      let [response, sent] = ['', 0];
      const socket = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true });
      const write = (chunk: Buffer) => {
        sent += chunk.length;
        return socket.write(Buffer.concat([Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from('\r\n')]));
      };
      const block = Buffer.alloc(65536);
      const more = () => {
        while (!socket.destroyed && write(block));
      };
      socket.on('data', (chunk) => {
        response += chunk;
      });
      socket.on('drain', more);
      socket.on('error', () => {});
      socket.on('close', () => resolve({ response, sent }));
      socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nTransfer-Encoding: chunked\r\n\r\n`);
      write(Buffer.from(`--${BOUNDARY}\r\n${fileHeader('a', 'a.png')}\r\n\r\n`));
      write(content);
      more();
    });

  it('cuts off an endless upload, after answering it', async (t) => {
    const directory = folder(t);
    const app = await serve(
      t,
      createUploader({ storage: disk({ directory }) }).single('a', { accept: 'image', maxSize: '1mb' }),
    );
    const { response, sent } = await flood(app.port, png);
    assert.match(response, /^HTTP\/1\.1 413 /);
    assert.match(response, /FILE_TOO_LARGE/);
    // 2mb is the limit for the whole request. The rest is the allowance and what sits in socket buffers.
    assert.ok(sent < 12 * MB, `the client could send ${(sent / MB).toFixed(1)}mb`);
    assert.deepEqual(filesIn(directory), []);
    onlyError(app);
  });

  it('cuts off an endless request that has the wrong content type', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: 'image' }, { maxTotalSize: '1mb' }));
    const socketClosed = new Promise<string>((resolve) => {
      let response = '';
      const socket = net.connect({ port: app.port, host: '127.0.0.1', allowHalfOpen: true });
      const block = Buffer.concat([Buffer.from('10000\r\n'), Buffer.alloc(65536), Buffer.from('\r\n')]);
      const more = () => {
        while (!socket.destroyed && socket.write(block));
      };
      socket
        .on('data', (chunk) => {
          response += chunk;
        })
        .on('drain', more)
        .on('error', () => {})
        .on('close', () => resolve(response));
      socket.write('POST / HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\n\r\n');
      more();
    });
    assert.match(await socketClosed, /^HTTP\/1\.1 415 /);
  });

  it('refuses a declared length over the limit without reading it', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: 'image' }, { maxTotalSize: '1kb' }));
    const response = await new Promise<string>((resolve) => {
      const socket = net.connect(app.port, '127.0.0.1');
      socket.once('data', (chunk) => {
        socket.destroy();
        resolve(String(chunk));
      });
      socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nContent-Length: 999999999\r\n\r\n`);
    });
    assert.match(response, /^HTTP\/1\.1 413 [\s\S]*REQUEST_TOO_LARGE/);
  });

  it('counts the whole request, including text, junk and unnamed files', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: 'image', optional: true }, { maxTotalSize: 20_000 }));
    const send = (body: Buffer) => post(app.url, new Uint8Array(body) as Buffer, { 'content-type': MULTIPART });
    const big = Buffer.alloc(30_000, 'x');
    for (const body of [
      raw(['Content-Disposition: form-data; name="t"', big]),
      Buffer.concat([big, raw()]),
      Buffer.concat([raw(), big]),
      raw(['Content-Disposition: form-data; name="a"\r\nContent-Type: application/octet-stream', big]),
    ]) {
      assert.equal((await send(body)).body.code, 'REQUEST_TOO_LARGE');
    }
  });

  it('limits text fields', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: 'image', optional: true, maxSize: '40mb' }));
    const many = (count: number, size: number) =>
      Array.from({ length: count }, (_, i): [string, string] => [`f${i}`, 'x'.repeat(size)]);
    const cases: [string, string][][] = [
      many(1001, 1),
      many(1, MB + 1),
      many(5, 300_000),
      [['n'.repeat(101), '1']],
      [[`a${'[b]'.repeat(6)}`, '1']],
      [['a[1000000000]', '1']],
      [['a[101]', '1']],
    ];
    for (const parts of cases)
      assert.equal((await post(app.url, form(...parts))).body.code, 'TEXT_FIELD_LIMIT', parts[0]?.[0].slice(0, 40));
    assert.equal((await post(app.url, form(...many(1000, 10)))).status, 200);
    assert.equal((await post(app.url, form(['a[100][b][c][d][e]', '1']))).status, 200);
  });

  it('stops storage and cleans up when the client disconnects', async (t) => {
    const directory = folder(t);
    let aborted = false;
    const { calls, storage } = spy(disk({ directory }));
    const watched: StorageAdapter = {
      ...storage,
      store(file, context) {
        context.signal.addEventListener('abort', () => {
          aborted = true;
        });
        return storage.store(file, context);
      },
    };
    const app = await serve(t, createUploader({ storage: watched }).array('a', { accept: 'image' }));
    const socket = net.connect(app.port, '127.0.0.1');
    const body = raw([fileHeader('a', '1.png'), png], [fileHeader('a', '2.png'), Buffer.concat([png, Buffer.alloc(MB)])]);
    socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nContent-Length: ${body.length}\r\n\r\n`);
    socket.write(body.subarray(0, body.length / 2));
    await until(() => calls.stored.length === 2);
    socket.destroy();
    await until(() => app.errors.length > 0);
    assert.equal(onlyError(app).errorCode, 'REQUEST_ABORTED');
    assert.equal(aborted, true);
    assert.deepEqual(filesIn(directory), []);
  });
});

describe('failing closed', () => {
  it('turns every broken body into one error', async (t) => {
    const { calls, storage } = spy();
    const app = await serve(t, createUploader({ storage }).single('a', { accept: 'image' }));
    const whole = raw([fileHeader('a', 'a.png'), Buffer.concat([png, Buffer.alloc(50_000)])]);
    const bodies: [Buffer, string][] = [
      ...[10, 60, 150, 20_000, whole.length - 6].map((end): [Buffer, string] => [whole.subarray(0, end), MULTIPART]),
      [Buffer.from('junk'), MULTIPART],
      [Buffer.alloc(0), MULTIPART],
      [whole, 'multipart/form-data'],
      [whole, 'multipart/form-data; boundary=other'],
      [raw(['Content-Disposition: form-data; filename="a.png"', png]), MULTIPART],
    ];
    for (const [i, [body, type]] of bodies.entries()) {
      const response = await post(app.url, new Uint8Array(body) as Buffer, { 'content-type': type });
      assert.equal(response.status, 400, `case ${i}`);
      assert.match(response.body.code, /^(MALFORMED_BODY|FILE_REQUIRED)$/, `case ${i}`);
      assert.equal(app.errors.length, i + 1);
    }
    assert.equal(app.handled, 0);
    assert.ok(calls.removed.length <= calls.stored.length);
    assert.equal((await post(app.url, '{}', { 'content-type': 'application/json' })).body.code, 'NOT_MULTIPART');
  });

  it('does not mistake a broken multipart header for a request without files', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: 'image', optional: true }));
    const body = new Uint8Array(raw([fileHeader('a', 'a.png'), exe])) as Buffer;
    const types = ['; boundary=boundary;', '; boundary', '; boundary="boundary', '; boundary=a b', ''];
    for (const [i, type] of types.entries()) {
      const response = await post(app.url, body, { 'content-type': `multipart/form-data${type}` });
      assert.equal(`${response.status} ${response.body.code}`, '400 MALFORMED_BODY', type);
      assert.equal(app.errors.length, i + 1);
    }
    assert.equal(app.handled, 0);
  });

  it('reports a client that left before the upload started', async (t) => {
    const slow: RequestHandler = (_req, _res, next) => void setTimeout(next, 100);
    const { calls, storage } = spy();
    const app = await serve(t, [slow, createUploader({ storage }).single('a', { accept: 'image' })]);
    const body = raw([fileHeader('a', 'a.png'), png]);
    for (const sent of [0, 100, body.length]) {
      app.errors.length = 0;
      const socket = net.connect(app.port, '127.0.0.1');
      socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nContent-Length: ${body.length}\r\n\r\n`);
      socket.write(body.subarray(0, sent));
      setTimeout(() => socket.destroy(), 20);
      await until(() => app.errors.length > 0, 1000);
      assert.equal(onlyError(app).errorCode, 'REQUEST_ABORTED');
    }
    assert.deepEqual(calls.stored, []);
  });

  it('treats every kind of storage failure as a failure, without leaking details', async (t) => {
    const secret = 'secret-bucket at /srv/private';
    const broken: [string, StorageAdapter['store']][] = [
      [
        'rejects',
        async () => {
          throw new Error(secret);
        },
      ],
      [
        'throws',
        () => {
          throw new Error(secret);
        },
      ],
      ['rejects with nothing', () => Promise.reject(undefined)],
      [
        'rejects halfway',
        async ({ stream }) => {
          for await (const _ of stream) throw new Error(secret);
          return { key: 'x' };
        },
      ],
      [
        'destroys the stream',
        async ({ stream, key }) => {
          stream.destroy(new Error(secret));
          return { key };
        },
      ],
      ['never reads the file', async ({ key }) => ({ key })],
    ];
    for (const [name, store] of broken) {
      const removed: string[] = [];
      const app = await serve(
        t,
        createUploader({
          storage: {
            name: 'broken',
            store,
            async remove(key) {
              removed.push(key);
            },
          },
        }).single('a', { accept: 'image' }),
      );
      const { status, body } = await post(app.url, form(['a', Buffer.concat([png, Buffer.alloc(300_000)]), 'a.png']));
      assert.equal(`${status} ${body.code}`, '500 STORAGE_FAILED', name);
      assert.doesNotMatch(JSON.stringify([body, onlyError(app)]), /secret|private/, name);
    }
  });

  it('reports the original error when cleaning up fails too', async (t) => {
    const storage: StorageAdapter = {
      ...memory(),
      async remove() {
        throw new Error('cannot delete');
      },
    };
    const app = await serve(t, createUploader({ storage }).fields({ a: { accept: 'image' }, b: { accept: 'pdf' } }));
    assert.equal((await post(app.url, form(['a', png, 'a.png'], ['b', exe, 'b.pdf']))).body.code, 'TYPE_NOT_ALLOWED');
    assert.equal(onlyError(app).cleanupErrors?.length, 1);
  });

  it('rejects thrown values that Express would not treat as errors', async (t) => {
    for (const value of [undefined, null, 'route', 0]) {
      const app = await serve(
        t,
        createUploader({
          key: () => {
            throw value;
          },
        }).single('a', { accept: 'image' }),
      );
      assert.equal((await post(app.url, form(['a', png, 'a.png']))).body.code, 'INVALID_KEY');
    }
  });
});

describe('field names', () => {
  it('cannot pollute objects', async (t) => {
    const route = createUploader().fields({ a: { accept: 'image', optional: true } });
    const app = await serve(t, route, (req) => Object.keys(req.body as object));
    const { status } = await post(
      app.url,
      form(
        ['__proto__[polluted]', '1'],
        ['__proto__', '1'],
        ['constructor[prototype][polluted]', '1'],
        ['x[__proto__][polluted]', '1'],
      ),
    );
    assert.equal(status, 200);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    for (const field of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      assert.equal((await post(app.url, form([field, png, 'a.png']))).body.code, 'UNEXPECTED_FIELD', field);
    }
  });
});

it('reads no environment variables and does nothing on import', () => {
  const sources = fs.readdirSync('dist', { recursive: true }).filter((name) => String(name).endsWith('.js'));
  for (const name of sources)
    assert.doesNotMatch(
      fs.readFileSync(path.join('dist', String(name)), 'utf8'),
      /process\.env|child_process|\beval\(|new Function/,
      String(name),
    );
});
