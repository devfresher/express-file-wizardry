# Security guide

## What this package does

- Checks the content of every file before storing it. See [File types](file-types.md).
- Limits the size of each file and of the whole request, the number of files and text fields, and how deeply field names can nest (5 levels, and lists of 100).
- Stores files under random names. The client's file name is never used as a path.
- Removes what it stored if any part of the upload fails. This covers the upload itself. If your handler fails afterwards, remove the files yourself, or turn on `cleanupRejected` so a finished response of 400 or higher removes them. Failures while removing an upload are listed in the `UploadError`'s `cleanupErrors`. Failures after `cleanupRejected` go to `onCleanupError`.
- Never replaces an existing file on disk or in the cloud storages, unless you allow it. Memory storage does not check for repeated keys.
- Passes every failure to your error handler, so a route cannot run by mistake after a failed upload.
- Keeps internal details, such as paths and bucket names, out of error messages.

## What your app must do

### Check the user first

Put authentication before the upload middleware. Otherwise anyone can fill your storage, even if your handler rejects them later:

```ts
app.post('/avatar', requireLogin, avatar, (req, res) => {
  res.json({ key: avatar.get(req).key });
});
```

If you use cookies to log users in, protect upload routes against cross-site requests (CSRF). Any website can make a browser send a `multipart/form-data` form to your app. `SameSite` cookies or a CSRF token prevent this. Send the token in a header, because form fields are only readable after the upload.

### Limit how often users can upload

The limits in this package apply to one request. Use a rate limiter such as `express-rate-limit` to limit requests, and keep track of how much each user has stored.

Memory storage deserves extra care: ten files of 10 MB can use 100 MB for a single request. Set `maxTotalSize`, or use another storage.

### Set timeouts

Node.js ends any request that takes longer than 5 minutes. That protects you from clients that send very slowly, but can be too short for large files:

```ts
const server = app.listen(3000);
server.requestTimeout = 30 * 60 * 1000; // 30 minutes
```

Your own `key` and `onError` functions have no time limit. If they call another service, give that call a timeout.

If your app is behind a proxy such as nginx, set its size and time limits as well.

### Serving files safely

A file that is harmless to store can be harmful to open on your domain. A script in an HTML or SVG file could act as the logged-in user.

- **Do not store uploads in a folder served by `express.static()`.** Send them from a route that checks access.
- **Set `X-Content-Type-Options: nosniff`**, so browsers do not guess another type.
- **Prefer downloads**, with `Content-Disposition: attachment`, for everything except images other than SVG, audio and video.
- **Use a separate domain for user files** if you can, such as `myapp-files.com` for `myapp.com`.

```ts
app.use('/files', requireLogin);
app.get('/files/:key', (req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.download(req.params.key, 'download', { root: '/srv/private-uploads' }, (error) => {
    if (error) next(error);
  });
});
```

S3 and Azure storage mark everything except images other than SVG, audio, video, PDFs and plain text as a download, so SVG is a download too. **Cloudinary and disk storage do not.** For disk, use a route like the one above. If you serve Cloudinary from your own domain, do not accept HTML, SVG or XML there.

### Treat client values as untrusted

`file.originalname` and `file.clientMimetype` come from the client. Escape them in HTML, do not write them to logs unescaped, and never build paths or commands from them. `res.download(path, name)` encodes the name for you.

If you use `originalname` in a `key` function, path tricks are rejected, but users can still choose names that clash or mislead. Prefer the `id` and `file.extension` you are given.

### Scanning for malware

This package does not scan files. If other people will open them, store new files as "pending", scan them in the background with a tool such as ClamAV, and only make them available once they pass.

### Reading files

- **CSV:** a cell starting with `=`, `+`, `-` or `@` can run as a formula when someone opens an exported file in a spreadsheet. Escape such cells when you export.
- **Images:** a small file can expand to an enormous picture. Set a pixel limit in your image library. `sharp` has one by default.
- **Archives:** check names and total size before you extract anything.

## Storage details

- **S3:** if the server stops during a large upload, unfinished parts stay in the bucket and cost money. Add a lifecycle rule that aborts incomplete multipart uploads after a day.
- **Azure:** unfinished blocks are deleted by Azure after a week.
- **Cloudinary:** files are sent in buffered parts of up to 20 MB, and each part is collected in memory before it is sent.
- **All cloud storages:** if the connection drops after a file is saved but before the service replies, the upload is reported as failed and the file can stay behind. If this matters to you, regularly compare your storage with the keys in your database.
- **Give the app only the access it needs:** writing and deleting in one bucket or container.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
