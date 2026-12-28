# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## Unreleased

### Documentation

- `npm run bench` compares memory and disk uploads with plain Multer. The [benchmark guide](docs/benchmarks.md) describes the method.

## 3.1.0

### Added

- `cleanupRejected` removes the files of an upload when the response finishes with status 400 or higher. It is off by default. A route can override the uploader. Files stay if the client disconnects before the response finishes, and on Express 4 if an async handler rejects without a response. If removal fails, `onCleanupError` is called.

### Documentation

- The S3 storage tests now also run against MinIO in Docker. Cloudflare R2 and Backblaze B2 have not been tested.
- The README links to the documentation on [the File Wizardry website](https://filewizardry.pages.dev/docs), and the package homepage points to the website.
- Corrected the descriptions of `maxFiles`, custom `matches`, renamed files, SVG downloads, Cloudinary uploads, repeated keys in memory storage, ignored options, `req.file` and `req.files`, and cleanup after failed uploads. The package's behaviour is unchanged.

## 3.0.0

A rewrite. The API is new, so read the [migration guide](docs/migration-v3.md) before upgrading from 2.x. Version 2 stays available as `npm install express-file-wizardry@2`, and gets security fixes for six months after this release.

### Upgrading from 2.x

- Set up a route with `createUploader()` and `single`, `array` or `fields`. Read the stored file with `.get(req)`.
- A failed upload goes to your Express error handler, and the route does not run. `req.fileValidationError` is never set. Remove those checks.
- The error is an `UploadError`, with `status` and `errorCode`. It has no `code`. If your error handler reads another field, convert the error in `onError`.
- Each file is limited to 10 MB by default. `array` takes up to 10 files by default, and a `fields` rule without `maxFiles` takes one. A file of 0 bytes is rejected unless you set `allowEmpty: true`. Version 2 had no size limit unless you set one, and accepted empty files.
- The content of each file is checked before it is stored. A renamed file is stored under its detected type if the rule accepts that type, and refused otherwise. Version 2 trusted the type the client claimed.
- `req.file` and `req.files` are still filled in, without `filename`, `destination` or `encoding`. They are typed without installing `@types/multer`.
- `multer` is the only dependency. A clean install no longer pulls in the AWS or Cloudinary packages. Memory and disk storage are included. For S3, import `express-file-wizardry/s3` and install `@aws-sdk/client-s3` and `@aws-sdk/lib-storage`. For Cloudinary, import `express-file-wizardry/cloudinary` and install `cloudinary` 2.7 or later.
- Azure Blob Storage is new, in `express-file-wizardry/azure`. It needs `@azure/storage-blob`.
- Files stored in S3 are private by default. Version 2 made them public.
- S3 and Azure store everything except images other than SVG, audio, video, PDFs and plain text as downloads, so an uploaded page or SVG cannot run on your storage domain.
- Cloudinary stores PDFs and other documents as raw files. A stored file's `key` is all you need to delete it.
- Requires Node.js 22 or later. If you use TypeScript, it requires 5.0 or later.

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
