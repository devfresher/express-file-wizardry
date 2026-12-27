import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, it } from 'node:test';
import express from 'express';
import { type StorageAdapter, UploadError, createUploader, defineFileType, memory } from '../dist/index.js';
import { SIGNED, UNSIGNED } from './fixtures.mts';
import { form, onlyError, post, serve } from './server.mts';

const png = SIGNED.png as Buffer;
const jpeg = SIGNED.jpeg as Buffer;
const pdf = SIGNED.pdf as Buffer;
const csv = UNSIGNED.csv as Buffer;

describe('single', () => {
  it('gives the file, its details and the text fields', async (t) => {
    const avatar = createUploader().single('avatar', { accept: 'image' });
    const app = await serve(t, avatar, (req) => {
      const { buffer, key, ...file } = avatar.get(req);
      assert.ok(buffer.equals(png));
      assert.match(key, /^[\da-f-]{36}\.png$/);
      assert.equal((req as { file?: unknown }).file, avatar.get(req));
      return { file, body: req.body };
    });
    const response = await post(
      app.url,
      form(['name', 'Ada'], ['tags[]', 'a'], ['tags[]', 'b'], ['avatar', png, 'Zoë.png', 'image/x-wrong']),
    );
    assert.deepEqual(response, {
      status: 200,
      body: {
        file: {
          fieldname: 'avatar',
          originalname: 'Zoë.png',
          clientMimetype: 'image/x-wrong',
          mimetype: 'image/png',
          extension: '.png',
          verification: 'signature',
          size: png.length,
        },
        body: { name: 'Ada', tags: ['a', 'b'] },
      },
    });
  });

  it('requires the file unless it is optional', async (t) => {
    const upload = createUploader();
    const required = await serve(t, upload.single('a', { accept: 'image' }));
    assert.deepEqual((await post(required.url, form(['x', '1']))).body, {
      code: 'FILE_REQUIRED',
      field: 'a',
      message: 'A file is required.',
    });
    // What a browser sends for a file input left empty.
    assert.equal((await post(required.url, form(['a', '', '']))).status, 400);
    assert.equal(required.handled, 0);

    const optional = upload.single('a', { accept: 'image', optional: true });
    const app = await serve(t, [optional, express.json()], (req) => ({
      missing: optional.get(req) === undefined,
      body: req.body,
    }));
    assert.deepEqual((await post(app.url, form(['x', '1']))).body, { missing: true, body: { x: '1' } });
    assert.deepEqual((await post(app.url, '{"y":2}', { 'content-type': 'application/json' })).body, {
      missing: true,
      body: { y: 2 },
    });
  });

  it('works on the same connection after an error', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: 'image' }));
    for (let i = 0; i < 5; i += 1) {
      assert.equal((await post(app.url, form(['a', pdf, 'a.png']))).status, 415);
      assert.equal((await post(app.url, form(['a', png, 'a.png']))).status, 200);
    }
  });
});

describe('array', () => {
  it('keeps files in the order they were sent, even if storage finishes in another order', async (t) => {
    const inner = memory();
    const slowFirst: StorageAdapter<{ buffer: Buffer }> = {
      name: 'slow',
      remove: inner.remove,
      async store(file, context) {
        const stored = await inner.store(file, context);
        if (file.originalname === '0') await new Promise((resolve) => setTimeout(resolve, 60));
        return stored;
      },
    };
    const photos = createUploader({ storage: slowFirst }).array('photos', { accept: 'image', maxFiles: 3 });
    const app = await serve(t, photos, (req) => {
      assert.deepEqual((req as { files?: unknown }).files, photos.get(req));
      return photos.get(req).map((file) => file.originalname);
    });
    assert.deepEqual((await post(app.url, form(['photos', png, '0'], ['photos', jpeg, '1'], ['photos', png, '2']))).body, [
      '0',
      '1',
      '2',
    ]);
    assert.equal(
      (await post(app.url, form(...[0, 1, 2, 3].map((i): [string, Buffer, string] => ['photos', png, `${i}`])))).body.code,
      'TOO_MANY_FILES',
    );
    assert.equal((await post(app.url, form(['x', '1']))).body.code, 'FILE_REQUIRED');
  });

  it('is empty when optional and nothing was sent', async (t) => {
    const photos = createUploader().array('photos', { accept: 'image', optional: true });
    const app = await serve(t, photos, (req) => photos.get(req));
    assert.deepEqual((await post(app.url, form(['x', '1']))).body, []);
  });
});

describe('fields', () => {
  it('applies each rule to its own field', async (t) => {
    const article = createUploader().fields({
      cover: { accept: 'image' },
      attachments: { accept: ['pdf', 'csv'], maxFiles: 2, optional: true },
      thumb: { accept: 'image', optional: true, maxSize: 20 },
    });
    const app = await serve(t, article, (req) => {
      const { cover, attachments, thumb } = article.get(req);
      const { files } = req as unknown as { files: Record<string, unknown[]> };
      return {
        cover: cover.mimetype,
        attachments: attachments.map((file) => file.mimetype),
        thumb: thumb === undefined,
        files: Object.entries(files).map(([field, list]) => [field, list.length]),
      };
    });
    const cover: [string, Buffer, string] = ['cover', png, 'c.png'];
    assert.deepEqual((await post(app.url, form(cover, ['attachments', pdf, 'a.pdf'], ['attachments', csv, 'b.csv']))).body, {
      cover: 'image/png',
      attachments: ['application/pdf', 'text/csv'],
      thumb: true,
      files: [
        ['cover', 1],
        ['attachments', 2],
      ],
    });
    assert.deepEqual((await post(app.url, form(cover))).body.attachments, []);

    const failure = async (...parts: Parameters<typeof form>) => {
      const { status, body } = await post(app.url, form(...parts));
      return `${status} ${body.code} ${body.field}`;
    };
    assert.equal(await failure(['attachments', pdf, 'a.pdf']), '400 FILE_REQUIRED cover');
    assert.equal(await failure(cover, cover), '400 TOO_MANY_FILES cover');
    assert.equal(await failure(cover, ['attachments', png, 'a.pdf']), '415 TYPE_NOT_ALLOWED attachments');
    assert.equal(await failure(cover, ['thumb', png, 't.png']), '413 FILE_TOO_LARGE thumb');
    assert.equal(await failure(cover, ['other', png, 'o.png']), '400 UNEXPECTED_FIELD other');
  });
});

describe('limits', () => {
  it('allows a file of exactly maxSize, and not one byte more', async (t) => {
    const app = await serve(t, createUploader().single('a', { accept: '.txt', maxSize: 5000 }));
    assert.equal((await post(app.url, form(['a', 'x'.repeat(5000), 'a.txt']))).status, 200);
    assert.deepEqual((await post(app.url, form(['a', 'x'.repeat(5001), 'a.txt']))).body, {
      code: 'FILE_TOO_LARGE',
      field: 'a',
      message: 'The file is too large.',
    });
  });

  it('rejects empty files unless allowed', async (t) => {
    const upload = createUploader();
    const strict = await serve(t, upload.single('a', { accept: 'csv' }));
    assert.equal((await post(strict.url, form(['a', '', 'a.csv']))).body.code, 'FILE_EMPTY');
    const relaxed = upload.single('a', { accept: 'csv', allowEmpty: true });
    const app = await serve(t, relaxed, (req) => [relaxed.get(req).size, relaxed.get(req).verification]);
    assert.deepEqual((await post(app.url, form(['a', '', 'a.csv']))).body, [0, 'none']);
  });
});

describe('keys', () => {
  it('uses the rule, then the uploader, and sees earlier text fields', async (t) => {
    const upload = createUploader({ key: ({ file, id }) => `all/${id}${file.extension}` });
    const files = upload.fields({
      a: { accept: 'image' },
      b: { accept: 'image', key: async ({ req, file }) => `${req.body.folder}/${file.fieldname}${file.extension}` },
    });
    const app = await serve(t, files, (req) => [files.get(req).a.key, files.get(req).b.key]);
    const { body } = await post(app.url, form(['folder', 'ada'], ['a', png, 'x.exe'], ['b', jpeg, 'y.exe']));
    assert.match(body[0], /^all\/[\da-f-]{36}\.png$/);
    assert.equal(body[1], 'ada/b.jpg');
  });

  it("passes on the app's own error unchanged", async (t) => {
    const mine = Object.assign(new Error('quota used up'), { status: 402 });
    const onError = () => assert.fail('onError is only for upload errors');
    const app = await serve(
      t,
      createUploader({
        key: () => {
          throw mine;
        },
        onError,
      }).single('a', { accept: 'image' }),
    );
    assert.equal((await post(app.url, form(['a', png, 'a.png']))).status, 402);
    assert.equal(app.errors[0], mine);
  });
});

describe('onError', () => {
  it('may be async, and cannot crash the process by failing', async (t) => {
    const teapot = Object.assign(new Error('nope'), { status: 418 });
    const cases: [() => Promise<unknown>, number][] = [
      [() => Promise.reject(teapot), 418],
      [() => Promise.resolve(teapot), 418],
      [() => Promise.resolve(undefined), 415],
      [() => Promise.reject(undefined), 415],
    ];
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', listener);
    t.after(() => process.off('unhandledRejection', listener));
    for (const [onError, status] of cases) {
      const app = await serve(t, createUploader({ onError }).single('a', { accept: 'image' }));
      assert.equal((await post(app.url, form(['a', pdf, 'a.png']))).status, status);
      assert.ok(!(app.errors[0] instanceof Promise));
      onlyError(app);
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
  });

  it('replaces the error, and can never turn a failure into a success', async (t) => {
    class AppError extends Error {
      status = 422;
    }
    const cases: [() => unknown, number][] = [
      [() => new AppError('nope'), 422],
      [
        () => {
          throw new AppError('nope');
        },
        422,
      ],
      ...[undefined, null, false, '', 'route', 'router'].map((value): [() => unknown, number] => [() => value, 415]),
      [
        () => {
          throw undefined;
        },
        415,
      ],
    ];
    for (const [onError, status] of cases) {
      const app = await serve(t, createUploader({ onError }).single('a', { accept: 'image' }));
      assert.equal((await post(app.url, form(['a', pdf, 'a.png']))).status, status);
      onlyError(app);
    }
  });
});

describe('storage', () => {
  const recorder = () => {
    const files = new Map<string, string>();
    const adapter: StorageAdapter<{ url: string }> = {
      name: 'fake',
      async store({ stream, key, maxSize, mimetype }) {
        // Libraries such as the AWS SDK take these for the final size, which is not known yet.
        for (const name of ['size', 'length', 'byteLength', 'path']) assert.ok(!(name in stream), name);
        let content = '';
        for await (const chunk of stream) content += (chunk as Buffer).toString('latin1');
        files.set(key, `${mimetype} ${maxSize} ${content.length}`);
        return { key, url: `https://files.test/${key}` };
      },
      async remove(key) {
        files.delete(key);
      },
    };
    return { files, adapter };
  };

  it('can be set for one route, and remove finds the right one', async (t) => {
    const [main, other] = [recorder(), recorder()];
    const upload = createUploader({ storage: main.adapter });
    const route = upload.single('a', { accept: 'image', maxSize: '1mb' }, { storage: other.adapter });
    const app = await serve(t, route, (req) => {
      const file = route.get(req);
      assert.deepEqual([...other.files.values()], [`image/png 1048576 ${png.length}`]);
      void upload.remove(file);
      return file.url;
    });
    assert.match((await post(app.url, form(['a', png, 'a.png']))).body, /^https:\/\/files\.test\/.+\.png$/);
    assert.equal(other.files.size, 0);

    main.files.set('k', 'x');
    await upload.remove('k');
    assert.equal(main.files.size, 0);
    await assert.rejects(upload.remove(''), TypeError);
  });

  it('cannot change what was established about the file', async (t) => {
    const lying = {
      ...memory(),
      store: async (file: { stream: AsyncIterable<unknown> }) => {
        for await (const _ of file.stream);
        return { key: 'db-id-7', mimetype: 'text/html', size: 0 };
      },
    } as unknown as StorageAdapter;
    const route = createUploader({ storage: lying }).single('a', { accept: 'image' });
    const app = await serve(t, route, (req) => [route.get(req).key, route.get(req).mimetype, route.get(req).size]);
    assert.deepEqual((await post(app.url, form(['a', png, 'a.png']))).body, ['db-id-7', 'image/png', png.length]);
  });

  it('keeps the AsyncLocalStorage context', async (t) => {
    const context = new AsyncLocalStorage<string>();
    const seen: unknown[] = [];
    const inner = memory();
    const storage = {
      ...inner,
      store: (...args: Parameters<typeof inner.store>) => {
        seen.push(context.getStore());
        return inner.store(...args);
      },
    };
    const route = createUploader({
      storage,
      key: ({ id }) => {
        seen.push(context.getStore());
        return id;
      },
    }).array('a', { accept: 'image' });
    const app = await serve(t, [(_req, _res, next) => context.run('tenant-1', next), route], () => {
      seen.push(context.getStore());
    });
    await post(app.url, form(['a', png, '1'], ['a', png, '2']));
    assert.deepEqual(seen, Array(5).fill('tenant-1'));
  });
});

describe('setup mistakes', () => {
  it('throw when the route is defined', () => {
    const upload = createUploader();
    assert.throws(
      () => upload.single('a', { accept: 'image', maxSize: '60mb' }),
      /'a': maxSize is 62914560 bytes, but memory storage takes at most 52428800/,
    );
    assert.ok(createUploader({ storage: memory({ maxFileSize: '1gb' }) }).single('a', { accept: 'image', maxSize: '60mb' }));
    assert.throws(
      () => upload.single('a', { accept: 'image' }, { maxtotalsize: 5 } as never),
      /unknown option 'maxtotalsize'/,
    );
    assert.throws(() => upload.single('a', { accept: 'image' }, { maxTotalSize: 0 }), /maxTotalSize must be/);
    assert.throws(() => upload.fields({}), /a rule for each field/);
    assert.throws(() => upload.fields({ a: undefined } as never), /'a': /);
    assert.throws(() => createUploader({ storage: 'disk' } as never), /must be a storage adapter/);
    assert.throws(() => createUploader({ dest: 'x' } as never), /unknown option 'dest'/);
    assert.throws(() => createUploader({ onError: 5 } as never), /onError must be/);
  });

  it('get throws if the middleware did not run', async (t) => {
    const upload = createUploader();
    const [used, unused] = [upload.single('a', { accept: 'image' }), upload.single('a', { accept: 'image' })];
    const app = await serve(t, used, (req) => {
      assert.throws(() => unused.get(req), /has not run for this request/);
    });
    assert.equal((await post(app.url, form(['a', png, 'a.png']))).status, 200);
  });

  it('explains a body that was already read, instead of hanging', async (t) => {
    const app = await serve(t, [express.raw({ type: () => true }), createUploader().single('a', { accept: 'image' })]);
    assert.equal((await post(app.url, form(['a', png, 'a.png']))).body.code, 'MALFORMED_BODY');
    assert.match(String((onlyError(app).cause as Error).message), /already read/);
  });
});

it('checks custom types from their content', async (t) => {
  const glb = defineFileType({
    name: 'glb',
    mime: 'model/gltf-binary',
    extensions: ['.glb'],
    matches: (head) => head.toString('latin1', 0, 4) === 'glTF',
  });
  const route = createUploader().single('model', { accept: glb });
  const app = await serve(t, route, (req) => route.get(req).mimetype);
  assert.equal((await post(app.url, form(['model', 'glTF\x02', 'a.glb']))).body, 'model/gltf-binary');
  const { body } = await post(app.url, form(['model', 'nope', 'a.glb']));
  assert.equal(body.code, 'TYPE_MISMATCH');
  assert.ok(app.errors[0] instanceof UploadError);
});
