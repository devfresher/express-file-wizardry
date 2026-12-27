// Runs against Azurite, Microsoft's local version of Azure Storage, in Docker: npm run test:storage
import { ContainerClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createUploader } from '../../dist/index.js';
import { azure } from '../../dist/storage/azure.js';
import { adapterConformance } from '../../dist/testing/index.js';
import { RISKY, SIGNED, exe } from '../fixtures.mts';
import { MULTIPART, fileHeader, form, onlyError, post, raw, serve, until } from '../server.mts';
import { startContainer } from './container.mts';

// mcr.microsoft.com/azure-storage/azurite:3.38.0
const IMAGE =
  'mcr.microsoft.com/azure-storage/azurite@sha256:c26024d62bf4a5b88a40968afd217234c00e1fc9a4790dc6105d1ca7979f6eec';
const MB = 1024 ** 2;
const png = SIGNED.png as Buffer;

// Exists only inside the container.
const account = 'localtesting';
const accountKey = randomBytes(32).toString('base64');
const { url, stop } = await startContainer(IMAGE, {
  port: 10000,
  env: { AZURITE_ACCOUNTS: `${account}:${accountKey}` },
  command: ['azurite-blob', '--blobHost', '0.0.0.0', '--inMemoryPersistence', '--skipApiVersionCheck'],
  ready: { path: '/', status: 400 },
});
after(stop);

const containerNamed = (name: string) =>
  new ContainerClient(`${url}/${account}/${name}`, new StorageSharedKeyCredential(account, accountKey));
const container = containerNamed('uploads');
const storage = azure({ container });
before(async () => void (await container.create()));

const read = async (key: string): Promise<Buffer | undefined> => {
  const blob = container.getBlobClient(key);
  return (await blob.exists()) ? blob.downloadToBuffer() : undefined;
};
const blobs = async (options = {}) => {
  const names: string[] = [];
  for await (const { name } of container.listBlobsFlat(options)) names.push(name);
  return names;
};

describe('conformance', () => {
  for (const { name, run } of adapterConformance({ adapter: storage, read })) it(name, run);
  it('left no files behind', async () => assert.deepEqual(await blobs(), []));
});

describe('stored files', () => {
  it('are private, and have the type we detected', async (t) => {
    const upload = createUploader({ storage });
    const route = upload.single('a', { accept: ['image', '.svg', '.html'] });
    const app = await serve(t, route, (req) => route.get(req));
    const send = async (content: Buffer, filename: string) => {
      const { status, body } = await post(app.url, form(['a', content, filename, 'text/html']));
      assert.equal(status, 200, String((app.errors[0] as Error | undefined)?.cause));
      assert.equal(body.container, 'uploads');
      assert.ok(body.etag);
      const { contentType, contentDisposition } = await container.getBlobClient(body.key).getProperties();
      assert.ok(
        [401, 403, 404].includes((await fetch(`${container.url}/${body.key}`)).status),
        'readable without credentials',
      );
      await upload.remove(body);
      return `${contentType} ${contentDisposition}`;
    };
    assert.equal(await send(png, 'evil.html'), 'image/png undefined');
    assert.equal(await send(RISKY.svg as Buffer, 'a.svg'), 'image/svg+xml attachment');
    assert.equal(await send(RISKY.html as Buffer, 'a.html'), 'text/html attachment');
    assert.deepEqual(await blobs(), []);
  });

  it('arrive complete when they are large enough to be sent in blocks', async (t) => {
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
    const params = { blobHTTPHeaders: { blobCacheControl: 'max-age=60' }, metadata: { source: 'form' } };
    const send = async (overwrite: boolean, content: Buffer) => {
      const adapter = azure({ container, overwrite, params });
      const app = await serve(t, createUploader({ storage: adapter, key: () => 'fixed' }).single('a', { accept: 'image' }));
      const { status } = await post(app.url, form(['a', content, 'a.png']));
      const { cause } = (app.errors[0] ?? {}) as { cause?: { code?: string } };
      return cause ? `${status} ${cause.code}` : status;
    };
    assert.equal(await send(false, png), 200);
    assert.equal(await send(false, SIGNED.gif as Buffer), '500 BlobAlreadyExists');
    assert.equal(await send(false, Buffer.concat([png, Buffer.alloc(6 * MB)])), '500 BlobAlreadyExists', 'in blocks');
    assert.ok((await read('fixed'))?.equals(png), 'the first file is untouched');
    assert.equal(await send(true, SIGNED.gif as Buffer), 200);
    assert.ok((await read('fixed'))?.equals(SIGNED.gif as Buffer));
    const { cacheControl, metadata, contentType } = await container.getBlobClient('fixed').getProperties();
    assert.deepEqual([cacheControl, metadata, contentType], ['max-age=60', { source: 'form' }, 'image/gif']);
    assert.deepEqual(params, { blobHTTPHeaders: { blobCacheControl: 'max-age=60' }, metadata: { source: 'form' } });
    await container.getBlobClient('fixed').createSnapshot();
    await storage.remove('fixed');
    assert.deepEqual(await blobs({ includeSnapshots: true }), []);
  });
});

describe('failed uploads', () => {
  const large = Buffer.concat([png, Buffer.alloc(12 * MB)]);

  it('leave no file when another one is rejected', async (t) => {
    const app = await serve(t, createUploader({ storage }).array('a', { accept: 'image', maxSize: '20mb' }));
    assert.equal((await post(app.url, form(['a', png, '1.png'], ['a', large, '2.png'], ['a', exe, '3.png']))).status, 415);
    assert.deepEqual(await blobs(), []);
  });

  it('leave no file when one turns out to be too large', async (t) => {
    // The total limit is higher, so this is only noticed after the first blocks have been sent.
    const route = createUploader({ storage }).single('a', { accept: 'image', maxSize: '11mb' }, { maxTotalSize: '30mb' });
    const app = await serve(t, route);
    assert.equal((await post(app.url, form(['a', large, '1.png']))).body.code, 'FILE_TOO_LARGE');
    assert.deepEqual(await blobs(), []);
  });

  it('leave no file when the client disconnects', async (t) => {
    const upload = createUploader({ storage, key: ({ file }) => file.originalname });
    const app = await serve(t, upload.array('a', { accept: 'image', maxSize: '20mb' }));
    const body = raw([fileHeader('a', '1.png'), png], [fileHeader('a', '2.png'), large]);
    const socket = net.connect(app.port, '127.0.0.1');
    socket.on('error', () => {});
    socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Type: ${MULTIPART}\r\nContent-Length: ${body.length}\r\n\r\n`);
    socket.write(body.subarray(0, body.length - MB));
    const unfinished = async () => (await blobs({ includeUncommitedBlobs: true })).includes('2.png');
    for (let i = 0; i < 200 && !((await unfinished()) && (await blobs()).includes('1.png')); i += 1);
    assert.ok(await unfinished(), 'the first blocks have been sent');
    assert.deepEqual(await blobs(), ['1.png'], 'the first file is stored');
    socket.destroy();
    await until(() => app.errors.length > 0, 10_000);
    assert.equal(onlyError(app).errorCode, 'REQUEST_ABORTED');
    assert.deepEqual(await blobs(), []);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(await blobs(), [], 'nothing appears later');
  });

  it('do not reveal the container', async (t) => {
    const adapter = azure({ container: containerNamed('secret-container') });
    const app = await serve(t, createUploader({ storage: adapter }).single('a', { accept: 'image' }));
    const { status, body } = await post(app.url, form(['a', png, 'a.png']));
    assert.equal(status, 500);
    assert.doesNotMatch(JSON.stringify([body, onlyError(app)]), /secret|ContainerNotFound|localtesting/);
    assert.match(String(onlyError(app).cause), /container/i);
  });
});
