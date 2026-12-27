# express-file-wizardry

> **Version 3 is being built on this branch and is not released yet.** This page still describes version 2, which is what `npm install express-file-wizardry` gives you. Its code is on the [`2.x` branch](https://github.com/devfresher/express-file-wizardry/tree/2.x).

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

`express-file-wizardry` is an Express middleware for handling file uploads with support for different storage types including memory, disk, cloudinary and Amazon S3.

## Why express-file-wizardry

- **Simplified Configuration:** `express-file-wizardry` provides a straightforward API for handling file uploads with various storage options. Whether you prefer `in-memory storage`, `local disk storage`, or `cloud storage` with services like `Cloudinary` and `Amazon S3`, the configuration is simplified, allowing you to focus on your application logic.

- **Modularity and Separation of Concerns:** The package is designed with modularity in mind, separating concerns such as storage configuration, file filtering, and middleware setup. This makes the codebase clean, maintainable, and easy to extend.

- **Versatile File Type Support:** You can easily define the allowed file formats for uploads, ensuring that your application only accepts the types of files you expect. The package supports a wide range of file types, from images to documents and archives.

- **Flexible Storage Options:** Choose the storage type that best fits your application requirements. Whether you need fast in-memory storage for temporary files, local disk storage for persistent storage, cloudinary or Amazon S3 for scalable cloud storage, `express-file-wizardry` has you covered.

## Table of Contents

- [Installation](#installation)
- [Usage: JavaScript (CommonJS)](#usage-javascript-commonjs)
- [Usage: TypeScript (ESM)](#usage-typescript-esm)
- [API](#api)
- [Examples](#examples)
- [Future Enhancements / To-Do](#future-enhancements--to-do)
- [Contributing](#contributing)
- [License](#license)

## Installation

Install the package using npm:

```bash
npm install express-file-wizardry
```

## Usage: JavaScript (CommonJS)

``` javascript
const express = require('express');
const { FileWizardry } = require('express-file-wizardry');

const app = express();

const fileWizardry = new FileWizardry();

// Use memory storage (default)
fileWizardry.setStorageType('memory');

// Alternatively, use disk storage (default destination: 'uploads')
// fileWizardry.setStorageType('disk', { destination: '/path/to/upload/folder' });


// Or use Amazon S3 storage
// fileWizardry.setStorageType('amazons3', { accessKeyId: 'your-access-key', secretAccessKey:   'your-secret-key', region: 'your-region', bucket: 'your-bucket', acl: 'private' });

// Or use Cloudinary storage
// fileWizardry.setStorageType('cloudinary', { cloud_name: 'my-cloud', api_key: 'api-key', api_secret: 'api-secret' });

// Middleware for handling file uploads
app.post('/upload', fileWizardry.upload({ formats: ['image/jpeg', 'image/png'], fieldName: 'image' }), (req, res) => {

    if (req.fileValidationError) {
        return res.status(400).json({ error: req.fileValidationError.message });
    }

    // Handle successful upload
    res.json({ message: 'File uploaded successfully' });
    });

    app.listen(3000, () => {
    console.log('Server running on http://localhost:3000');
});
```

## Usage: TypeScript (ESM)

``` typescript
import express from 'express';
import { FileWizardry } from 'express-file-wizardry';

const app = express();

const fileWizardry = new FileWizardry();

// Use memory storage (default)
fileWizardry.setStorageType('memory');

// Alternatively, use disk storage (default destination: 'uploads')
// fileWizardry.setStorageType('disk', { destination: '/path/to/upload/folder' });

// Or use Amazon S3 storage
// fileWizardry.setStorageType('amazons3', { accessKeyId: 'your-access-key', secretAccessKey: 'your-secret-key', region: 'your-region', bucket: 'your-bucket', acl: 'private' });

// Or use Cloudinary storage
// fileWizardry.setStorageType('cloudinary', { cloud_name: 'my-cloud', api_key: 'api-key', api_secret: 'api-secret' });

// Middleware for handling file uploads
app.post('/upload', fileWizardry.upload({ formats: ['image/jpeg', 'image/png'], fieldName: 'image' }), (req, res) => {

    if (req.fileValidationError) {
        return res.status(400).json({ error: req.fileValidationError.message });
    }

    // Handle successful upload
    res.json({ message: 'File uploaded successfully' });
});

app.listen(3000, () => {
    console.log('Server running on http://localhost:3000');
});
```

## API

`FileWizardry`

`constructor(initialStorageType?: StorageType, options?: StorageTypeConfiguration)`

- `initialStorageType` (optional): Initial storage type. Default is 'memory'.
- `options` (optional): Storage options.

`upload(options: UploadOptions): RequestHandler`
Middleware for handling file uploads.

- `options`: Upload options.
  - `formats`: Array of allowed file formats.
  - `fieldName` (optional): Name of the field in the request.
  - `maxSize` (optional): Maximum file size in bytes.
  - `multiFile` (optional): Boolean, set to `true` for multiple file uploads.

    When handling multiple file uploads:
    - If `multiFile` is `true`, the uploaded files will be accessible with `req.files`.
    - If `multiFile` is `false` or not specified, the uploaded file will be accessible with `req.file`.

`setStorageType(storageType: StorageType, options?: StorageTypeConfiguration): void`
Set the storage type for file uploads.

- `storageType`: Storage type ('memory', 'disk', 'amazons3' or 'cloudinary').
- `options`: Storage options.
  - **disk**: `destination`, a folder or a multer destination function. Default: `uploads`.
  - **amazons3**: `bucket`, `region`, `accessKeyId` and `secretAccessKey`, plus any AWS SDK v3 `S3Client` option. Leave out both keys to use the SDK's default credentials. `acl` defaults to `public-read`, **which makes every file public**. Set it to `private` unless you need that. For buckets with ACLs disabled, use `bucket-owner-full-control`.
  - **cloudinary**: `cloud_name`, `api_key`, `api_secret` and an optional `folder`.

`deleteFile(storageType: StorageType, options): Promise<void>`
Delete a stored file. Await it, because a failed deletion rejects the promise.

- **disk**: `{ path }`, a file name or the `path` from the uploaded file. Paths outside the upload folder throw an error.
- **amazons3**: `{ key, Bucket }`
- **cloudinary**: `{ public_id }`

## Security notes

- **Always check `req.fileValidationError`.** The route still runs after a failed upload.
- **`formats` checks the type the client claims, not the file's content.** Do not rely on it alone for untrusted files.
- **With `multiFile: true`, a form with no files is accepted.** Check `req.files.length` if you need at least one.
- **Set `maxSize`.** There is no limit by default.

Version 3 changes all four of these defaults.

## Examples

For more examples, check the [examples](/examples/) directory.

## Future Enhancements / To-Do

Feel free to contribute to the improvement of `express-file-wizardry` by working on or suggesting the following enhancements:

- **Advanced File Filtering:** Enhance file filtering capabilities to support more advanced filtering options such as file size ranges, mime type checking, etc.

- **Middleware Options:** Provide additional options for middleware configuration to offer more flexibility to users.

- **More Storage Options:** Explore additional storage options based on user demand or emerging technologies.

If you have any suggestions or would like to contribute, feel free to open an issue or submit a pull request.

## Contributing

Please contact `fresher.dev01@gmail.com` if you're interested.
Contributions are welcome! See [CONTRIBUTING.md](/CONTRIBUTING.md) for more information.

## License

This project is licensed under the MIT License - see the [LICENSE](https://opensource.org/licenses/MIT) file for details.

## Credits

This project relies on the following packages:

- **multer-S3:** A fantastic library for Amazon S3 storage. Special thanks to [Linus Unnebäck](https://github.com/LinusU) for their valuable contribution to the Node.js community.

- **multer-storage-cloudinary:** Used in versions before 2.2.0. Kudos to the authors for their contribution.
