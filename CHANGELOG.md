# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## 3.0.0 (release candidate)

A rewrite with a new API. See the [migration guide](docs/migration-v3.md).

- One call sets up a route: `createUploader()` with `single`, `array` or `fields`, and typed files from `.get(req)`.
- Failed uploads go to your Express error handler, so a route can no longer run by mistake after one.
- `req.file` and `req.files` are still filled in, and are typed without installing `@types/multer`.
- Files are limited to 10 MB by default, and fields to 10 files.
- File types are checked from the content of each file, before it is stored.
- `multer` is the only dependency. Memory and disk storage are included. S3 storage is in `express-file-wizardry/s3`, and needs `@aws-sdk/client-s3` and `@aws-sdk/lib-storage` installed. Cloudinary storage is in `express-file-wizardry/cloudinary`, and needs `cloudinary` 2.7 or later.
- New: Azure Blob Storage, in `express-file-wizardry/azure`. It needs `@azure/storage-blob` installed.
- Files stored in S3 are private by default. Version 2 made them public.
- S3 and Azure store everything except images, audio, video, PDFs and plain text as downloads, so uploaded pages cannot run on your storage domain.
- Cloudinary stores PDFs and other documents as raw files. A stored file's `key` is all you need to delete it.
- Requires Node.js 22 or later.

## 2.2.0

The last feature release of version 2. It fixes serious bugs, and some fixes change behaviour, so please read this before upgrading.

### Check before you upgrade

- **S3 now uses the `region`, `accessKeyId` and `secretAccessKey` you pass in.** Earlier versions ignored them and used the environment instead. If the values in your code are wrong or out of date, uploads that worked before will fail. Remove them to keep using the environment. Passing only one of the two keys now throws an error at startup.
- **Cloudinary settings are no longer applied to your whole app.** If other code relied on this package calling `cloudinary.config()`, call it yourself.
- **Failed uploads no longer leave files behind.** `req.file` is unset and `req.files` is empty when `req.fileValidationError` is set, and files already stored from that request are removed.
- **`express` is now a peer dependency.** Your app's own version, 4 or 5, is used.

### Fixed

- `maxSize` stops a single-file upload at the limit. It used to receive the whole file first.
- `deleteFile` returns a promise, so it can be awaited and its errors handled.
- `deleteFile('disk')` looks in the configured `destination`, and refuses paths outside the upload folder.
- Two files with the same name in one request no longer overwrite each other.
- An empty file sent to S3 no longer hangs the request, and a disconnected client no longer leaves an S3 upload open.
- Characters that Cloudinary does not allow are replaced in public IDs.
- `req.fileValidationError` is now included in the published types.
- The README documented `uploadFile()`. The method is `upload()`.

### Added

- `acl` option for S3. The default is still `public-read`.

### Changed

- multer 1 is replaced by multer 2.5, and cloudinary 1 by cloudinary 2, which fix known vulnerabilities.
- S3 option types come from AWS SDK v3. `accessKeyId`, `secretAccessKey`, `sessionToken` and `s3ForcePathStyle` still work.
- Stored file names include a random part.
- The published package contains only `dist`, the README, the license and `package.json`.

### Removed

- The `aws-sdk` v2, `@google-cloud/storage` and `multer-storage-cloudinary` dependencies.

### Known limitations

These stay as they are in version 2, because changing them would break working apps. Version 3 fixes them.

- The route still runs after a failed upload, so it must check `req.fileValidationError`.
- A multi-file request with no files is accepted.
- `formats` checks the type the client claims, not the content.
- File names with non-English characters are garbled in `originalname`.

## 2.1.2 and earlier

See the [commit history](https://github.com/devfresher/express-file-wizardry/commits/v2.1.2).
