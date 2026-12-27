import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { after, afterEach, describe, it } from 'node:test';
import { createUploader } from '../dist/index.js';
import { type CloudinaryOptions, cloudinary } from '../dist/storage/cloudinary.js';
import { adapterConformance } from '../dist/testing/index.js';
import { startFakeCloudinary } from './fake-cloudinary.mts';
import { RISKY, SIGNED, exe } from './fixtures.mts';
import { MULTIPART, fileHeader, form, onlyError, post, raw, serve, until } from './server.mts';

const fake = await startFakeCloudinary('demo', 'local-key', 'local-secret');
after(fake.stop);
// Made-up values for the server above. The SDK chooses between HTTP and HTTPS when it is first loaded.
process.env.CLOUDINARY_URL = `cloudinary://local-key:local-secret@demo?upload_prefix=${encodeURIComponent(fake.url)}&signature_algorithm=sha256`;
const client = (await import('cloudinary')).default.v2;

const MB = 1024 ** 2;
const png = SIGNED.png as Buffer;
const storage = cloudinary({ client });

afterEach(() => {
  delete fake.control.respond;
  fake.requests.length = 0;
});

describe('conformance', () => {
  const read = async (key: string) => (fake.assets.get(key) ?? fake.assets.get(`raw/upload/${key}`))?.content;
  for (const { name, run } of adapterConformance({ adapter: storage, read, emptyFiles: false })) it(name, run);
  it('left no files behind', () => assert.deepEqual([...fake.assets.keys()], []));
});

describe('stored files', () => {
  it('have the right kind, a random name and a url', async (t) => {
    const upload = createUploader({ storage });
    const route = upload.single('a', { accept: 'any' });
    const app = await serve(t, route, (req) => route.get(req));
    const expected: [Buffer, RegExp][] = [
      [png, /^image\/upload\/[\da-f-]{36}$/],
      [SIGNED.mp4 as Buffer, /^video\/upload\/[\da-f-]{36}$/],
      [SIGNED.mp3 as Buffer, /^video\/upload\/[\da-f-]{36}$/],
      [SIGNED.pdf as Buffer, /^raw\/upload\/[\da-f-]{36}\.pdf$/],
      [RISKY.html as Buffer, /^raw\/upload\/[\da-f-]{36}\.html$/],
    ];
    for (const [content, key] of expected) {
      const { body } = await post(app.url, form(['a', content, 'my secret & name.png', 'image/png']));
      assert.match(body.key, key);
      assert.equal(body.url, `https://res.cloudinary.test/demo/${body.key.replace('/upload/', '/upload/v1/')}`);
      const asset = fake.assets.get(body.key);
      assert.ok(asset?.content.equals(content));
      assert.doesNotMatch(JSON.stringify(asset?.params), /secret & name/, "the client's file name is not sent");
      await upload.remove(body);
    }
    assert.equal(fake.assets.size, 0);
  });

  it('can be authenticated, and then have no url', async (t) => {
    const upload = createUploader({ storage: cloudinary({ client, access: 'authenticated' }) });
    const route = upload.single('a', { accept: 'image' });
    const app = await serve(t, route, (req) => route.get(req));
    const { body } = await post(app.url, form(['a', png, 'a.png']));
    assert.match(body.key, /^image\/authenticated\//);
    assert.ok(!('url' in body));
    // The key is enough, even for an uploader with other settings.
    await createUploader({ storage }).remove(body.key);
    assert.equal(fake.assets.size, 0);
  });

  it('are not replaced unless overwrite is on, and the older file survives the failure', async (t) => {
    const send = async (options: Partial<CloudinaryOptions>, content: Buffer) => {
      const upload = createUploader({ storage: cloudinary({ client, ...options }), key: () => 'fixed.png' });
      const app = await serve(t, upload.array('a', { accept: 'image', maxSize: '20mb' }));
      return (await post(app.url, form(['a', content, 'a.png']))).status;
    };
    assert.equal(await send({}, png), 200);
    assert.equal(await send({}, Buffer.concat([png, png])), 500);
    assert.equal(await send({}, Buffer.concat([png, Buffer.alloc(13 * MB)])), 500, 'in parts');
    assert.ok(fake.assets.get('image/upload/fixed')?.content.equals(png));
    assert.equal(await send({ overwrite: true, params: { tags: ['x', 'y'] } }, Buffer.concat([png, png])), 200);
    const asset = fake.assets.get('image/upload/fixed');
    assert.equal(asset?.content.length, png.length * 2);
    assert.equal(asset?.params.tags, 'x,y');
    await storage.remove('image/upload/fixed');
  });

  it('work with a folder, and with characters Cloudinary does not allow', async (t) => {
    const upload = createUploader({ storage: cloudinary({ client, params: { folder: 'team' } }), key: () => 'a&b=c#d.png' });
    const route = upload.single('a', { accept: 'image' });
    const app = await serve(t, route, (req) => route.get(req).key);
    const { body } = await post(app.url, form(['a', png, 'a.png']));
    assert.equal(body, 'image/upload/team/a_b=c_d');
    await upload.remove(body);
    assert.equal(fake.assets.size, 0);
  });
});

describe('requests', () => {
  it('are split into parts of a size Cloudinary accepts', async (t) => {
    const route = createUploader({ storage }).single('a', { accept: 'image', maxSize: '50mb' });
    const app = await serve(t, route, (req) => route.get(req).key);
    const sizes = [6 * MB, 6 * MB + 1, 12 * MB, 13 * MB];
    for (const [i, parts] of [1, 2, 2, 3].entries()) {
      fake.requests.length = 0;
      const content = Buffer.concat([png, randomBytes((sizes[i] as number) - png.length)]);
      const { body } = await post(app.url, form(['a', content, 'a.png']));
      assert.ok(fake.assets.get(body)?.content.equals(content));
      assert.equal(fake.requests.length, parts, `${content.length} bytes`);
      await storage.remove(body);
    }
  });

  it('are not made for a file that is rejected or never finishes', async (t) => {
    const app = await serve(t, createUploader({ storage }).single('a', { accept: 'image', maxSize: '1mb' }));
    assert.equal((await post(app.url, form(['a', exe, 'a.png']))).status, 415);
    assert.equal((await post(app.url, form(['a', Buffer.concat([png, Buffer.alloc(MB)]), 'a.png']))).status, 413);
    const body = raw([fileHeader('a', 'a.png'), Buffer.concat([png, Buffer.alloc(MB / 2)])]);
    const socket = net.connect(app.port, '127.0.0.1');
    socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nContent-Length: ${body.length}\r\n\r\n`);
    socket.write(body.subarray(0, body.length - 100), () => socket.destroy());
    await until(() => app.errors.length === 3);
    assert.deepEqual(fake.requests, []);
  });

  it('never finish a large file that fails halfway', async (t) => {
    const route = createUploader({ storage }).single('a', { accept: 'image', maxSize: '13mb' }, { maxTotalSize: '40mb' });
    const app = await serve(t, route);
    assert.equal(
      (await post(app.url, form(['a', Buffer.concat([png, Buffer.alloc(20 * MB)]), 'a.png']))).body.code,
      'FILE_TOO_LARGE',
    );
    assert.ok(fake.requests.length > 0);
    assert.ok(fake.requests.every(({ range }) => range?.endsWith('/-1')));
    assert.equal(fake.assets.size, 0);
  });
});

describe('failures', () => {
  it('of any kind become one error without details for the client', async (t) => {
    const app = await serve(t, createUploader({ storage }).single('a', { accept: 'image' }));
    const cases: [string, NonNullable<typeof fake.control.respond>, RegExp][] = [
      [
        'an error',
        (_req, res) => void res.status(400).json({ error: { message: 'account secret-account over quota' } }),
        /over quota/,
      ],
      ['an unknown status', (_req, res) => void res.status(503).end(), /503/],
      ['a broken response', (_req, res) => void res.status(200).end('<html>'), /invalid JSON/],
      ['an empty response', (_req, res) => void res.json({}), /did not confirm/],
      ['a lost connection', (_req, res) => void res.destroy(), /hang up|ECONNRESET/],
    ];
    for (const [name, respond, cause] of cases) {
      app.errors.length = 0;
      fake.control.respond = respond;
      const { status, body } = await post(app.url, form(['a', png, 'a.png']));
      assert.equal(`${status} ${body.code}`, '500 STORAGE_FAILED', name);
      const error = onlyError(app);
      assert.ok(error.cause instanceof Error, name);
      assert.match(error.cause.message, cause, name);
      assert.doesNotMatch(JSON.stringify([body, error]), /secret-account/, name);
    }
  });

  it('include a server that stops answering', async (t) => {
    const impatient = cloudinary({ client, params: { timeout: 200 } });
    const app = await serve(t, createUploader({ storage: impatient }).single('a', { accept: 'image' }));
    fake.control.respond = () => {};
    const { status, body } = await post(app.url, form(['a', png, 'a.png']));
    assert.equal(`${status} ${body.code}`, '500 STORAGE_FAILED');
    assert.match(String(onlyError(app).cause), /timeout/i);
  });

  it('leave no file when the client disconnects just before Cloudinary confirms it', async (t) => {
    const app = await serve(t, createUploader({ storage }).single('a', { accept: 'image' }));
    let confirm: (() => void) | undefined;
    fake.control.respond = (_req, res) => {
      delete fake.control.respond;
      fake.assets.set('image/upload/late', { content: png, params: {} });
      confirm = () => void res.json({ public_id: 'late', secure_url: 'x' });
    };
    const body = raw([fileHeader('a', 'a.png'), png]);
    const socket = net.connect(app.port, '127.0.0.1');
    socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nContent-Length: ${body.length}\r\n\r\n`);
    socket.write(body);
    await until(() => confirm !== undefined);
    socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    confirm?.();
    await until(() => app.errors.length === 1);
    assert.equal(onlyError(app).errorCode, 'REQUEST_ABORTED');
    assert.equal(fake.assets.size, 0);
  });

  it('to delete are reported, except when the file is already gone', async () => {
    await storage.remove('image/upload/never-existed');
    fake.control.respond = (_req, res) => void res.status(500).json({ error: { message: 'broken' } });
    await assert.rejects(storage.remove('image/upload/x'), /^Error: broken$/);
    fake.control.respond = (_req, res) => void res.json({ result: 'error' });
    await assert.rejects(storage.remove('image/upload/x'), /did not delete/);
    for (const key of ['x', 'folder/x', 'image/x', 'image/private/x', 'image/upload/'])
      await assert.rejects(storage.remove(key), /not a Cloudinary file key/);
  });

  it('reach the client when a file has to be removed after another was rejected', async (t) => {
    const app = await serve(t, createUploader({ storage }).array('a', { accept: 'image' }));
    assert.equal((await post(app.url, form(['a', png, '1.png'], ['a', png, '2.png'], ['a', exe, '3.png']))).status, 415);
    assert.equal(fake.assets.size, 0);
  });
});

it('rejects mistakes in its options', () => {
  const bad: [object, RegExp][] = [
    [{}, /client must be v2/],
    [{ client: {} }, /client must be v2/],
    [{ client, cloud_name: 'x' }, /unknown option 'cloud_name'/],
    [{ client, access: 'private' }, /access must be/],
    [{ client, overwrite: 1 }, /overwrite must be/],
    [{ client, params: { public_id: 'x' } }, /cannot contain public_id/],
  ];
  for (const [options, message] of bad) assert.throws(() => cloudinary(options as never), message);
});

it("never changes the app's Cloudinary settings", () => {
  const { cloud_name, api_key, access, type } = client.config() as Record<string, unknown>;
  assert.deepEqual([cloud_name, api_key, access, type], ['demo', 'local-key', undefined, undefined]);
});
