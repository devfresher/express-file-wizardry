# Moving from version 2 to version 3

Version 3 has a new API, because the old one could not be made safe without breaking apps anyway. Most routes take a few minutes to change.

## Before you start

- You need Node.js 22 or later.
- If you use TypeScript, you need 5.0 or later. TypeScript 4.9 cannot read the package's types.
- Cloud packages are no longer included. [Install the one you use](../README.md#install).
- You no longer need `@types/multer`, unless your own code uses `multer` too.
- Version 2 stays available: `npm install express-file-wizardry@2`. It gets security fixes for six months after 3.0.0 is released.

## A route, before and after

Version 2:

```js
const { FileWizardry } = require('express-file-wizardry');

const fileWizardry = new FileWizardry('disk', { destination: 'uploads' });

app.post('/avatar', fileWizardry.upload({ formats: ['image/jpeg', 'image/png'], fieldName: 'avatar' }), (req, res) => {
  if (req.fileValidationError) {
    return res.status(400).json({ error: req.fileValidationError.message });
  }
  res.json({ file: req.file.filename });
});
```

Version 3:

```ts
import express from 'express';
import { createUploader, disk } from 'express-file-wizardry';

const app = express();
const upload = createUploader({ storage: disk({ directory: 'uploads' }) });
const avatar = upload.single('avatar', { accept: ['image/jpeg', 'image/png'] });

app.post('/avatar', avatar, (req, res) => {
  res.json({ file: avatar.get(req).key });
});
```

**Remove every `req.fileValidationError` check.** It is never set any more. Failed uploads go to your [error handler](../README.md#errors), and the route does not run.

## Errors

An `UploadError` has `status` and `errorCode`. It has no `code`. If your error handler reads some other field, convert the error in `onError`:

```ts
const upload = createUploader({
  onError: (error) => Object.assign(new AppError(error.message, error.status), { code: error.errorCode }),
});
```

## What changes without an error

These can surprise you even if your code still compiles:

- **Files are limited to 10 MB by default**, and `array` routes, which replace `multiFile`, to 10 files. A `fields` rule without `maxFiles` takes one file. Version 2 had no size limit unless you set one. Set `maxSize` and `maxFiles` if you need more.
- **Empty files are rejected.** A file of 0 bytes is refused unless you set `allowEmpty: true`.
- **Content is checked.** A file renamed to an allowed extension is refused if the rule does not accept what it really is, such as a program named `photo.png`. If the rule accepts that type, the file is stored under its detected type: a PNG named `report.pdf` is stored as a PNG when you accept images.
- **A request without files is rejected**, also for several files. Use `optional: true` to allow it.
- **S3 files are private.** Version 2 made them public by default. Existing files do not change.
- **Status codes are more precise:** 413 for size and 415 for type, instead of whatever your route sent.
- **Stored names are random** and no longer contain the original name. Save `file.originalname` if you want to show it.
- **Cloudinary stores video, audio and documents too**, not only images. PDFs are now raw files, so image transformations do not work on them.

## Everything else

| Version 2 | Version 3 |
|---|---|
| `new FileWizardry(type, options)`, `setStorageType()` | `createUploader({ storage })`. For another storage, create another uploader or use the route's `storage` option |
| `upload({ fieldName })` | `upload.single(field, rule)` |
| `multiFile: true` | `upload.array(field, rule)` |
| Default field names `uploadFile` and `uploadFiles` | Removed. Name the field |
| `formats` | `accept` |
| `formats: ['image/svg+xml']` and other risky types | The same type in `accept`. [Read this first](security.md#serving-files-safely) |
| `formats: ['application/octet-stream']` | `accept: 'any'`, or [define the type](file-types.md#types-this-package-does-not-know) |
| `maxSize` | `maxSize`, which also takes strings such as `'5mb'` |
| `req.fileValidationError` | An `UploadError` in your error handler |
| `deleteFile(type, options)` | `await upload.remove(key)` |
| `getStorage()` | Removed. Keep the adapter in a variable |
| `mimeTypes` and `storage` types | `Accept`, and each storage's own options type |

### Storage options

| Version 2 | Version 3 |
|---|---|
| `'memory'` | `memory()`, the default |
| `'disk'`, `{ destination }` | `disk({ directory })`. For a `destination` function, use `key` |
| `'amazons3'`, `{ region, accessKeyId, secretAccessKey, bucket }` | `s3({ client: new S3Client({ region, credentials }), bucket })` |
| `acl: 'public-read'` | A bucket policy or CDN. If you really need it: `params: { ACL: 'public-read' }` |
| `'cloudinary'`, `{ cloud_name, api_key, api_secret }` | `cloudinary({ client })`, after setting up `client` with `client.config()` |
| Cloudinary `folder` | `key: ({ id }) => 'my-folder/' + id`, or `params: { folder }` |

### File properties

| Version 2 | Version 3 |
|---|---|
| Disk: `filename` | `key` |
| Disk: `path` | `path`, now always a full path |
| Disk: `destination` | Removed |
| S3: `location` | Removed, because files are private. Create a signed URL from `key` |
| S3: `key`, `bucket`, `etag` | The same |
| Cloudinary: `path` | `url` |
| Cloudinary: `filename` | `publicId` |
| `encoding` | Removed |

`req.file` and `req.files` still work, but their entries have no `filename`, `destination` or `encoding`. Use `key` where you used `filename`.

## Deleting files stored by version 2

`upload.remove()` works with old files too, if you give it the right key:

| Storage | Key |
|---|---|
| Disk | The file name, relative to `directory` |
| S3 | The same key as before |
| Cloudinary | `image/upload/` followed by the public ID |
