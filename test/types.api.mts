// Checked by the compiler only (npm run test:types). It is never run.
import express from 'express';
import { type FileRule, type StorageAdapter, type UploadedFile, createUploader, disk, memory } from '../dist/index.js';
import { type CloudinaryOptions, cloudinary } from '../dist/storage/cloudinary.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const isTrue = <T extends true>(): T => true as T;

const app = express();
const inMemory = createUploader();
const onDisk = createUploader({
  storage: disk({ directory: 'x' }),
  key: ({ req, file, id }) => `${req.path}/${id}${file.extension}`,
  cleanupRejected: true,
  onCleanupError: (errors, req) => errors.length + req.url.length,
});
type InMemory = UploadedFile<StorageAdapter<{ buffer: Buffer }>>;
type OnDisk = UploadedFile<StorageAdapter<{ path: string }>>;

const one = inMemory.single('a', { accept: 'image', maxSize: '5mb' });
isTrue<Equal<ReturnType<typeof one.get>, InMemory>>();
const maybe = onDisk.single('a', { accept: ['pdf', '.csv', 'image/*'], optional: true });
isTrue<Equal<ReturnType<typeof maybe.get>, OnDisk | undefined>>();
const required = onDisk.single('a', { accept: 'any', optional: false, key: ({ id }) => id });
isTrue<Equal<ReturnType<typeof required.get>, OnDisk>>();
const many = onDisk.array('a', { accept: 'image', maxFiles: 3, optional: true });
isTrue<Equal<ReturnType<typeof many.get>, OnDisk[]>>();

const overridden = onDisk.single(
  'a',
  { accept: 'csv' },
  { storage: memory(), maxTotalSize: '20mb', cleanupRejected: false },
);
isTrue<Equal<ReturnType<typeof overridden.get>, InMemory>>();

const mixed = onDisk.fields({
  cover: { accept: 'image' },
  files: { accept: 'pdf', maxFiles: 2, optional: true },
  thumb: { accept: 'image', optional: true },
});
isTrue<Equal<ReturnType<typeof mixed.get>, { cover: OnDisk; files: OnDisk[]; thumb: OnDisk | undefined }>>();

// A rule whose details are not known at compile time must not claim that the file is there.
declare const rule: FileRule;
const unknownRule = onDisk.single('a', rule);
isTrue<Equal<ReturnType<typeof unknownRule.get>, OnDisk | undefined>>();

// An adapter written in place gets its own types, not those of memory storage.
const custom = createUploader({
  storage: {
    name: 'custom',
    async store({ stream, key }) {
      stream.resume();
      return { key, url: 'x' };
    },
    async remove(key) {
      key.trim();
    },
  },
}).single('a', { accept: 'image' });
custom.get({} as express.Request).url.trim();
// @ts-expect-error not memory storage
void custom.get({} as express.Request).buffer;

declare const client: CloudinaryOptions['client'];
const inCloud = createUploader({ storage: cloudinary({ client }) }).single('a', { accept: 'image' });
inCloud.get({} as express.Request).url.trim();
const signedOnly = createUploader({ storage: cloudinary({ client, access: 'authenticated' }) }).single('a', {
  accept: 'image',
});
signedOnly.get({} as express.Request).publicId.trim();
// @ts-expect-error authenticated files have no public url
void signedOnly.get({} as express.Request).url;

app.post('/users/:id', one, (req, res) => {
  req.params.id.trim();
  res.json(one.get(req).buffer.length);
});
app.post('/', [one, maybe], (_req: express.Request, res: express.Response) => void res.end());

// @ts-expect-error accept is required
inMemory.single('a', {});
// @ts-expect-error not a preset
inMemory.single('a', { accept: 'images' });
// @ts-expect-error not a size
inMemory.single('a', { accept: 'image', maxSize: '5 megabytes' });
// @ts-expect-error maxFiles needs array()
inMemory.single('a', { accept: 'image', maxFiles: 2 });
// @ts-expect-error misspelt
inMemory.single('a', { accept: 'image', maxsize: 5 });
// @ts-expect-error misspelt
inMemory.fields({ a: { accept: 'image' }, b: { accept: 'pdf', optonal: true } });
