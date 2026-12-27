// Checks the Cloudinary storage against a real account. The automated tests use a stand-in server, so
// run this by hand before a release. It stores a few small files, and removes them again.
//
//   npm run build
//   CLOUDINARY_URL=cloudinary://<key>:<secret>@<cloud> node scripts/smoke-cloudinary.mjs
import { v2 as client } from 'cloudinary';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { cloudinary } from '../dist/storage/cloudinary.js';

if (!client.config().api_secret) {
  console.error('Set CLOUDINARY_URL first. It is on the API Keys page of your Cloudinary console.');
  process.exit(1);
}

const MB = 1024 ** 2;
const FOLDER = `upload-smoke-test-${randomUUID().slice(0, 8)}`;
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const storage = cloudinary({ client });
// Cloudinary refuses some extensions, such as .bin, so the large files are text.
const text = (bytes) => Buffer.from(randomBytes(bytes / 2).toString('hex'));
const stored = new Set();

const store = async (adapter, name, content, mimetype, stream = Readable.from([content], { objectMode: false })) => {
  const extension = /\.\w+$/.exec(name)?.[0] ?? '';
  const file = { fieldname: 'file', originalname: name, clientMimetype: mimetype, mimetype, extension, verified: true };
  const result = await adapter.store(
    { ...file, stream, key: `${FOLDER}/${name}`, maxSize: 10 * MB },
    { req: {}, signal: new AbortController().signal },
  );
  stored.add(result.key);
  return result;
};
const remove = async (key) => {
  await storage.remove(key);
  stored.delete(key);
};
const exists = async (key) => {
  const [resource_type, type, ...id] = key.split('/');
  try {
    await client.api.resource(id.join('/'), { resource_type, type });
    return true;
  } catch (failure) {
    if (failure?.error?.http_code === 404) return false;
    throw new Error(failure?.error?.message ?? 'Could not look up the file', { cause: failure });
  }
};
const download = async (url) => {
  const response = await fetch(url);
  return { status: response.status, content: Buffer.from(await response.arrayBuffer()) };
};

let failed = 0;
const check = async (name, run) => {
  try {
    const note = await run();
    console.log(`ok   ${name}${note ? `: ${note}` : ''}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}: ${error.message}`);
  }
};

await check('an image is public at its URL', async () => {
  const file = await store(storage, 'image.png', png, 'image/png');
  assert.equal(file.key, `image/upload/${FOLDER}/image`);
  assert.equal((await download(file.url)).status, 200);
});

await check('a text file comes back unchanged, whatever its name', async () => {
  const content = Buffer.from('a,b\n1,2\n');
  const file = await store(storage, "it's [1] (ñ) 文=@!&?#%.csv", content, 'text/csv');
  const { status, content: received } = await download(file.url);
  assert.equal(status, 200);
  assert.ok(received.equals(content), 'the content is different');
});

await check('a file sent in parts comes back unchanged', async () => {
  const content = text(8 * MB);
  const file = await store(storage, 'parts.txt', content, 'text/plain');
  const { status, content: received } = await download(file.url);
  assert.equal(status, 200);
  assert.ok(received.equals(content), 'the content is different');
});

await check('an existing file is not replaced', async () => {
  const first = Buffer.from('first');
  const { key, publicId, url } = await store(storage, 'fixed.txt', first, 'text/plain');
  await assert.rejects(store(storage, 'fixed.txt', Buffer.from('second'), 'text/plain'), /already exists/);
  await assert.rejects(store(storage, 'fixed.txt', text(8 * MB), 'text/plain'), /already exists/, 'in parts');
  assert.ok(await exists(key), `${publicId} is gone`);
  assert.ok((await download(`${url}?${randomUUID()}`)).content.equals(first), 'the content changed');
});

await check('an authenticated file needs a signed URL', async () => {
  const file = await store(
    cloudinary({ client, access: 'authenticated' }),
    'secret.txt',
    Buffer.from('secret'),
    'text/plain',
  );
  assert.equal(file.url, undefined);
  const settings = { resource_type: 'raw', type: 'authenticated', secure: true };
  const unsigned = await download(client.url(file.publicId, settings));
  assert.ok([401, 403, 404].includes(unsigned.status), `the unsigned URL answered ${unsigned.status}`);
  assert.equal((await download(client.url(file.publicId, { ...settings, sign_url: true }))).status, 200);
});

await check('an upload that stops halfway leaves nothing behind', async () => {
  const half = Readable.from(
    (async function* () {
      yield text(7 * MB);
      throw new Error('stopped');
    })(),
    { objectMode: false },
  );
  await assert.rejects(store(storage, 'half.txt', undefined, 'text/plain', half), /stopped/);
  assert.equal(await exists(`raw/upload/${FOLDER}/half.txt`), false);
});

await check('PDF files can be opened', async () => {
  const pdf = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n%%EOF',
  );
  const { url } = await store(storage, 'file.pdf', pdf, 'application/pdf');
  const { status } = await download(url);
  return status === 200
    ? 'yes'
    : `no (${status}). Allow PDF and ZIP delivery in your Cloudinary security settings if you need it`;
});

await check('empty files', async () => {
  try {
    await store(storage, 'empty.txt', Buffer.alloc(0), 'text/plain');
    return 'accepted';
  } catch (error) {
    return `refused (${error.message})`;
  }
});

await check('files are removed, and removing one twice is fine', async () => {
  for (const key of [...stored]) {
    await remove(key);
    await storage.remove(key);
    assert.equal(await exists(key), false, `${key} still exists`);
  }
});

await client.api.delete_folder(FOLDER).catch(() => {});
if (stored.size > 0) console.log(`Please delete these files yourself:\n${[...stored].join('\n')}`);
console.log(failed === 0 ? '\nAll checks passed.' : `\n${failed} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
