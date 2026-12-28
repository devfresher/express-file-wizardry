# express-file-wizardry

[![npm](https://img.shields.io/npm/v/express-file-wizardry)](https://www.npmjs.com/package/express-file-wizardry)
[![CI](https://github.com/devfresher/express-file-wizardry/actions/workflows/ci.yml/badge.svg)](https://github.com/devfresher/express-file-wizardry/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Safe, validated file uploads for Express: any file type and any storage.

[Documentation](https://filewizardry.pages.dev/docs) · [Getting started](https://filewizardry.pages.dev/docs/getting-started) · [API reference](https://filewizardry.pages.dev/docs/api-reference)

> **Upgrading from version 2?** See the [migration guide](docs/migration-v3.md). Version 2 is documented on the [`2.x` branch](https://github.com/devfresher/express-file-wizardry/tree/2.x).

```ts
import express from 'express';
import { createUploader, disk } from 'express-file-wizardry';

const app = express();
const upload = createUploader({ storage: disk({ directory: 'private-uploads' }) });
const avatar = upload.single('avatar', { accept: 'image', maxSize: '5mb' });

app.post('/avatar', avatar, (req, res) => {
  const file = avatar.get(req);
  res.json({ key: file.key, type: file.mimetype, size: file.size });
});

app.listen(3000);
```

Your route only runs if the upload succeeded: a real image, at most 5 MB, safely stored. Anything else goes to your Express error handler with the right status code, and files already stored from that upload are removed.

- **Checks content, not labels.** A program renamed to `photo.png` is rejected before it is stored. If the rule accepts what the file really is, it is stored as that type.
- **Cleans up.** If one file fails or the client disconnects during the upload, files already stored from that request are removed.
- **Streams.** Large files go to disk, S3 or Azure without being held in memory. Cloudinary storage sends them in buffered parts.
- **Small.** `multer` is the only dependency. Cloud packages are installed only if you use them.
- **Typed.** `avatar.get(req)` knows what your rule and storage provide.

It needs Node.js 22 or later, and Express 4 or 5. If you use TypeScript, you need 5.0 or later. With CommonJS, use `require`:

```js
const { createUploader, disk } = require('express-file-wizardry');
```

## Contents

- [Install](#install)
- [One file, several files, or several fields](#one-file-several-files-or-several-fields)
- [Rules](#rules)
- [What you get for each file](#what-you-get-for-each-file)
- [Storage](#storage)
- [File names and keys](#file-names-and-keys)
- [Deleting files](#deleting-files)
- [Errors](#errors)
- [Security](#security)
- [Examples and guides](#examples-and-guides)

## Install

```sh
npm install express-file-wizardry
```

Add the package for your storage, if it needs one:

| Storage | Import | Also install |
|---|---|---|
| Memory or disk | `express-file-wizardry` | Nothing |
| Amazon S3 and compatible services | `express-file-wizardry/s3` | `@aws-sdk/client-s3 @aws-sdk/lib-storage` |
| Cloudinary | `express-file-wizardry/cloudinary` | `cloudinary` |
| Azure Blob Storage | `express-file-wizardry/azure` | `@azure/storage-blob` |

## One file, several files, or several fields

```ts
// One file
const avatar = upload.single('avatar', { accept: 'image' });

// Several files in one field
const photos = upload.array('photos', { accept: 'image', maxFiles: 5 });

// Several fields. A rule with maxFiles gives an array, otherwise you get one file.
const article = upload.fields({
  cover: { accept: 'image' },
  attachments: { accept: ['pdf', '.docx'], maxFiles: 10, optional: true },
});

app.post('/articles', article, (req, res) => {
  const { cover, attachments } = article.get(req);
  res.json({ title: req.body.title, cover: cover.key, attachments: attachments.length });
});
```

Text fields are in `req.body`. `req.file` and `req.files` are filled in too, in the same places as with multer, and typed without `@types/multer`. Their entries have the [properties below](#what-you-get-for-each-file), and no `filename`, `destination` or `encoding`. Use `key` instead of `filename`. If your project also loads `@types/multer`, TypeScript still lists those three properties, but they are `undefined` at runtime. Prefer `.get(req)`: its types match your storage and rules.

## Rules

| Option | Default | Meaning |
|---|---|---|
| `accept` | Required | The file types to allow |
| `maxSize` | `'10mb'` | Largest size of each file: bytes, or a string such as `'500kb'` |
| `maxFiles` | `10` for `array` | Most files in the field. A `fields` rule without it takes one file |
| `optional` | `false` | Allow the request to leave the file out |
| `allowEmpty` | `false` | Allow files of 0 bytes |
| `key` | Random | Chooses where the file is stored. See [File names and keys](#file-names-and-keys) |

`accept` takes any mix of:

- presets: `'image'`, `'video'`, `'audio'`, `'document'`, `'spreadsheet'`, `'archive'`, `'csv'`, `'pdf'`
- extensions: `'.docx'`
- MIME types: `'image/png'`, `'image/*'`
- your own types, made with `defineFileType()`

To allow every file, use `accept: 'any'` on its own. The [file types guide](docs/file-types.md) lists what each preset contains and how files are checked.

A route can also limit the whole request, or use its own storage:

```ts
const photos = upload.array('photos', { accept: 'image' }, { maxTotalSize: '30mb', storage: memory() });
```

By default, the whole request may be as large as all its files at their largest, plus 1 MB for text fields.

Mistakes in uploader options and rules throw an error when your app starts, not when a user uploads something. `memory()`, `disk()` and `defineFileType()` ignore options they do not know at runtime, so check their spelling.

## What you get for each file

| Property | Meaning |
|---|---|
| `key` | Identifies the file in its storage. Save this |
| `size` | Size in bytes |
| `mimetype`, `extension` | The type found by this package. Safe to rely on, unless `verification` is `'none'` |
| `verification` | How the type was checked: `'signature'`, `'container'`, `'heuristic'` or `'none'`. See [the guide](docs/file-types.md#how-files-are-checked) |
| `fieldname` | The form field |
| `originalname`, `clientMimetype` | What the client claimed. **Never trust these** |

Each storage adds its own: `buffer` (memory), `path` (disk), `bucket` and `etag` (S3), `container` and `etag` (Azure), or `url`, `publicId` and `resourceType` (Cloudinary).

## Storage

Without a `storage` option, files are kept in memory as `file.buffer`. Memory storage refuses rules above 50 MB for each file, unless you raise `memory({ maxFileSize })`. It keeps no record of keys, so two files can have the same key.

### Disk

```ts
const upload = createUploader({ storage: disk({ directory: 'private-uploads' }) });
```

The folder is created if needed. Existing files are never replaced. Do not use a folder that your app serves or runs code from.

### Amazon S3

```ts
import { S3Client } from '@aws-sdk/client-s3';
import { createUploader } from 'express-file-wizardry';
import { s3 } from 'express-file-wizardry/s3';

const upload = createUploader({
  storage: s3({ client: new S3Client({ region: 'eu-west-1' }), bucket: 'my-uploads' }),
});
```

- Files are private unless your bucket says otherwise.
- Everything except images other than SVG, audio, video, PDFs and plain text is stored as a download. This includes SVG and HTML, so they cannot run on your storage domain. Azure storage does the same.
- `params` adds S3 settings to every file, such as `{ CacheControl: 'max-age=3600' }`.
- Compatible services work through the client's `endpoint` option. MinIO has been tested with the same checks as the local S3 tests. If a service does not support conditional writes, set `overwrite: true`.
- The credentials need `s3:PutObject`, `s3:DeleteObject` and `s3:AbortMultipartUpload`.

### Cloudinary

```ts
import { v2 as client } from 'cloudinary';
import { createUploader } from 'express-file-wizardry';
import { cloudinary } from 'express-file-wizardry/cloudinary';

const upload = createUploader({ storage: cloudinary({ client }) });
```

- **Files are public to anyone with the URL.** Names are random, so URLs cannot be guessed. With `access: 'authenticated'`, files only open through URLs you sign, and there is no `url` property.
- Images are stored as images, video and audio as video, and everything else as raw files.
- Files are sent in buffered parts of 6 to 20 MB, one part at a time. Each part is collected in memory before it is sent, and a file smaller than one part is collected whole.
- Cloudinary itself refuses some files, such as `.bin` and empty ones. It may also block opening PDF and ZIP files until you allow that in its security settings.
- `params` adds Cloudinary upload options to every file, such as `{ tags: ['avatar'] }`.

### Azure Blob Storage

```ts
import { DefaultAzureCredential } from '@azure/identity';
import { BlobServiceClient } from '@azure/storage-blob';
import { createUploader } from 'express-file-wizardry';
import { azure } from 'express-file-wizardry/azure';

const service = new BlobServiceClient('https://myaccount.blob.core.windows.net', new DefaultAzureCredential());
const upload = createUploader({ storage: azure({ container: service.getContainerClient('uploads') }) });
```

- Files are private unless your container allows public access.
- SVG, HTML and other files that could run on your storage domain are stored as downloads, as with S3.
- `params` adds Azure settings to every file, such as `{ metadata: { source: 'form' } }`.

For anything else, [write your own storage](docs/custom-storage.md). It takes two functions.

## File names and keys

Files get a random name with the right extension, such as `0b9c…e1.png`. To organise them, pass a `key` function for the uploader or for one rule:

```ts
const upload = createUploader({
  storage: disk({ directory: 'private-uploads' }),
  key: ({ file, id }) => `invoices/2026/${id}${file.extension}`,
});
```

It receives `req`, `file` and a random `id`, and may be async. Unsafe keys, such as ones containing `..`, are rejected.

On disk and in the cloud storages, a file never replaces an existing one with the same key, so the upload fails instead. Memory storage does not check for repeated keys. For the cloud storages you can allow it with `overwrite: true`. Be careful with that: if the request then fails, the new file is removed and the old one is gone.

## Deleting files

```ts
await upload.remove(savedKey);
```

This succeeds if the file is already gone. If a route has its own storage, pass the file itself instead of its key.

Files are only cleaned up automatically while the upload itself is running. Once your handler runs, the files stay stored. If your handler fails or turns the request down, remove them yourself, or turn on `cleanupRejected`:

```ts
const upload = createUploader({
  storage: disk({ directory: 'private-uploads' }),
  cleanupRejected: true,
  onCleanupError: (errors) => console.error(errors),
});
```

With `cleanupRejected`, the files of that upload are removed if the response finishes with status 400 or higher. A route can set `cleanupRejected` itself, which overrides the uploader. Files stay if the client disconnects before the response finishes, because the handler may already have saved the key. On Express 4, a rejected async handler does not send a response, so the files stay. Use Express 5, or catch the error and send a response. If removal fails, `onCleanupError` is called. The response has already been sent. Do not turn this on for a route that saves the key before it rejects the request. The [form example](examples/article-form.ts) uses this option.

## Errors

Failed uploads go to your Express error handler as an `UploadError`. Express uses its `status` by itself, so you only need a handler to choose the response:

```ts
import express, { type ErrorRequestHandler } from 'express';
import { UploadError } from 'express-file-wizardry';

const app = express();

const onError: ErrorRequestHandler = (error, _req, res, next) => {
  if (!(error instanceof UploadError)) return next(error);
  if (error.status >= 500) console.error(error, error.cause);
  res.status(error.status).json({ error: error.message, code: error.errorCode, field: error.field });
};

// After your routes
app.use(onError);
```

`message` is always safe to show. `cause` holds the original error, which can contain internal details, so log it but never send it.

Cleaning up after a failed upload can fail too, for example if storage is unavailable. Those files stay in storage, and the failures are listed in `error.cleanupErrors`. Log them, but never send them. If an error thrown by your own `key` function stops the upload, that error is passed on as it is, without `cleanupErrors`.

| `errorCode` | Status | Meaning |
|---|---|---|
| `FILE_REQUIRED` | 400 | A required file is missing |
| `FILE_EMPTY` | 400 | The file has 0 bytes |
| `TOO_MANY_FILES` | 400 | More files than the field allows |
| `UNEXPECTED_FIELD` | 400 | A file in a field you did not define |
| `MALFORMED_BODY` | 400 | The request could not be read |
| `TEXT_FIELD_LIMIT` | 400 | Too many text fields, too much text, or too deeply nested names |
| `REQUEST_ABORTED` | 400 | The client disconnected |
| `FILE_TOO_LARGE` | 413 | A file is over `maxSize` |
| `REQUEST_TOO_LARGE` | 413 | The request is over `maxTotalSize` |
| `NOT_MULTIPART` | 415 | The request is not `multipart/form-data` |
| `TYPE_NOT_ALLOWED` | 415 | The file is of a type you do not accept |
| `TYPE_MISMATCH` | 415 | The content does not match the file's label |
| `INVALID_KEY` | 500 | Your `key` function returned an unsafe key |
| `STORAGE_FAILED` | 500 | The storage reported an error |

If your app has its own error class, convert them all in one place. `onError` may be async, and returning nothing keeps the original error:

```ts
const upload = createUploader({
  onError: (error) => new AppError(error.message, error.status),
});
```

## Security

This package checks, limits and stores files. It cannot make a file safe to open, and it does not know who is uploading. Your app still needs to:

- check that the user is logged in **before** the upload middleware
- limit how often each user can upload
- serve files with `X-Content-Type-Options: nosniff`, ideally from a separate domain
- scan files for malware if other people will open them

The [security guide](docs/security.md) explains each one. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Examples and guides

- [Avatar to Cloudinary](examples/avatar-cloudinary.ts)
- [Large video to S3](examples/video-s3.ts)
- [Several PDFs on disk](examples/pdfs-disk.ts)
- [Form with a cover image, attachments and text](examples/article-form.ts)
- [CSV import from memory](examples/csv-import.ts)
- [Your own file type and storage](examples/custom-type-and-storage.ts)

The full documentation is on the [File Wizardry website](https://filewizardry.pages.dev/docs).

Guides: [file types](docs/file-types.md), [security](docs/security.md), [custom storage](docs/custom-storage.md), [moving from version 2](docs/migration-v3.md), [changelog](CHANGELOG.md).

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Built on [multer](https://github.com/expressjs/multer).
