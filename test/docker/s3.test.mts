// Runs against RustFS, an S3-compatible server, in Docker: npm run test:storage
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  NoSuchKey,
  S3Client,
} from '@aws-sdk/client-s3';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { after, before, describe, it } from 'node:test';
import { type StorageAdapter, createUploader } from '../../dist/index.js';
import { s3 } from '../../dist/storage/s3.js';
import { adapterConformance } from '../../dist/testing/index.js';
import { RISKY, SIGNED, exe } from '../fixtures.mts';
import { MULTIPART, fileHeader, form, onlyError, post, raw, serve, until } from '../server.mts';
import { startContainer } from './container.mts';

// rustfs/rustfs:1.1.0
const IMAGE = 'rustfs/rustfs@sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620';
// Exist only inside the container.
const credentials = { accessKeyId: 'local-testing', secretAccessKey: 'local-testing-secret' };
const Bucket = 'uploads';
const MB = 1024 ** 2;
const png = SIGNED.png as Buffer;

const env = { RUSTFS_ACCESS_KEY: credentials.accessKeyId, RUSTFS_SECRET_KEY: credentials.secretAccessKey };
const { url: endpoint, stop } = await startContainer(IMAGE, { port: 9000, env, ready: { path: '/health', status: 200 } });
const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials, maxAttempts: 8 });
const storage = s3({ client, bucket: Bucket });
after(() => {
  client.destroy();
  stop();
});
before(async () => {
  await client.send(new CreateBucketCommand({ Bucket }));
});

const read = async (Key: string): Promise<Buffer | undefined> => {
  try {
    const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
    return Buffer.from((await Body?.transformToByteArray()) ?? []);
  } catch (error) {
    if (error instanceof NoSuchKey) return undefined;
    throw error;
  }
};
const objects = async () => ((await client.send(new ListObjectsV2Command({ Bucket }))).Contents ?? []).map(({ Key }) => Key);
const openUploads = async () => (await client.send(new ListMultipartUploadsCommand({ Bucket }))).Uploads ?? [];

describe('conformance', () => {
  for (const { name, run } of adapterConformance({ adapter: storage, read })) it(name, run);

  it('left no files or parts behind', async () => {
    assert.deepEqual(await objects(), []);
    assert.deepEqual(await openUploads(), []);
  });
});

describe('stored files', () => {
  it('are private, and have the type we detected', async (t) => {
    const upload = createUploader({ storage });
    const route = upload.single('a', { accept: ['image', '.svg', '.html'] });
    const app = await serve(t, route, (req) => route.get(req));
    const send = async (content: Buffer, filename: string) => {
      const { status, body } = await post(app.url, form(['a', content, filename, 'text/html']));
      assert.equal(status, 200);
      assert.equal(body.bucket, Bucket);
      assert.ok(body.etag);
      const { ContentType, ContentDisposition } = await client.send(new HeadObjectCommand({ Bucket, Key: body.key }));
      assert.equal((await fetch(`${endpoint}/${Bucket}/${body.key}`)).status, 403, 'readable without credentials');
      await upload.remove(body);
      return `${ContentType} ${ContentDisposition}`;
    };
    assert.equal(await send(png, 'evil.html'), 'image/png undefined');
    assert.equal(await send(RISKY.svg as Buffer, 'a.svg'), 'image/svg+xml attachment');
    assert.equal(await send(RISKY.html as Buffer, 'a.html'), 'text/html attachment');
    assert.deepEqual(await objects(), []);
  });

  it('arrive complete when they are large enough to be sent in parts', async (t) => {
    const route = createUploader({ storage }).single('a', { accept: 'image', maxSize: '50mb' });
    const app = await serve(t, route, (req) => route.get(req));
    const large = Buffer.concat([png, randomBytes(23 * MB)]);
    const { status, body } = await post(app.url, form(['a', large, 'a.png']));
    assert.equal(status, 200, String((app.errors[0] as Error | undefined)?.cause));
    assert.equal(body.size, large.length);
    assert.ok((await read(body.key))?.equals(large));
    await storage.remove(body.key);
  });

  it('are not replaced unless overwrite is on', async (t) => {
    const send = async (overwrite: boolean, content: Buffer) => {
      const adapter = s3({ client, bucket: Bucket, overwrite, params: { CacheControl: 'max-age=60' } });
      const app = await serve(t, createUploader({ storage: adapter, key: () => 'fixed' }).single('a', { accept: 'image' }));
      const { status } = await post(app.url, form(['a', content, 'a.png']));
      const { cause } = (app.errors[0] ?? {}) as { cause?: Error };
      return cause ? `${status} ${cause.name}` : status;
    };
    const large = Buffer.concat([png, Buffer.alloc(6 * MB)]);
    assert.equal(await send(false, png), 200);
    assert.equal(await send(false, SIGNED.gif as Buffer), '500 PreconditionFailed');
    assert.equal(await send(false, large), '500 PreconditionFailed', 'in parts');
    assert.ok((await read('fixed'))?.equals(png), 'the first file is untouched');
    assert.deepEqual(await openUploads(), []);
    assert.equal(await send(true, SIGNED.gif as Buffer), 200);
    assert.ok((await read('fixed'))?.equals(SIGNED.gif as Buffer));
    assert.equal((await client.send(new HeadObjectCommand({ Bucket, Key: 'fixed' }))).CacheControl, 'max-age=60');
    await storage.remove('fixed');
  });
});

describe('failed uploads', () => {
  const large = Buffer.concat([png, Buffer.alloc(12 * MB)]);

  it('leave nothing in the bucket when another file is rejected', async (t) => {
    const app = await serve(t, createUploader({ storage }).array('a', { accept: 'image', maxSize: '20mb' }));
    assert.equal((await post(app.url, form(['a', png, '1.png'], ['a', large, '2.png'], ['a', exe, '3.png']))).status, 415);
    assert.deepEqual(await objects(), []);
    assert.deepEqual(await openUploads(), []);
  });

  it('leave nothing in the bucket when a file turns out to be too large', async (t) => {
    // The total limit is higher, so this is only noticed after the first part has been sent.
    const route = createUploader({ storage }).single('a', { accept: 'image', maxSize: '11mb' }, { maxTotalSize: '30mb' });
    const app = await serve(t, route);
    assert.equal((await post(app.url, form(['a', large, '1.png']))).body.code, 'FILE_TOO_LARGE');
    assert.deepEqual(await objects(), []);
    assert.deepEqual(await openUploads(), []);
  });

  it('leave no parts when the client disconnects', async (t) => {
    let started = 0;
    const watched: StorageAdapter = {
      ...storage,
      store: (...args) => {
        started += 1;
        return storage.store(...args);
      },
    };
    const app = await serve(t, createUploader({ storage: watched }).array('a', { accept: 'image', maxSize: '20mb' }));
    const body = raw([fileHeader('a', '1.png'), png], [fileHeader('a', '2.png'), large]);
    const socket = net.connect(app.port, '127.0.0.1');
    socket.on('error', () => {});
    socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nContent-Length: ${body.length}\r\n\r\n`);
    socket.write(body.subarray(0, body.length - MB));
    await until(() => started === 2);
    for (let i = 0; i < 200 && (await openUploads()).length === 0; i += 1);
    assert.equal((await openUploads()).length, 1, 'the upload in parts has started');
    socket.destroy();
    await until(() => app.errors.length > 0, 10_000);
    assert.equal(onlyError(app).errorCode, 'REQUEST_ABORTED');
    assert.deepEqual(await openUploads(), []);
    assert.deepEqual(await objects(), []);
  });

  it('do not reveal the bucket', async (t) => {
    const app = await serve(
      t,
      createUploader({ storage: s3({ client, bucket: 'secret-bucket' }) }).single('a', { accept: 'image' }),
    );
    const { status, body } = await post(app.url, form(['a', png, 'a.png']));
    assert.equal(status, 500);
    assert.doesNotMatch(JSON.stringify([body, onlyError(app)]), /secret|NoSuchBucket/);
    assert.match(String(onlyError(app).cause), /bucket/i);
  });
});
