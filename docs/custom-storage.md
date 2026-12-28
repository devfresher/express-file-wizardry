# Custom storage

A storage adapter is an object with a name and two functions. This one keeps files in a database:

```ts
const databaseStorage = (): StorageAdapter<{ savedAt: Date }> => ({
  name: 'database',
  maxFileSize: 5 * 1024 * 1024,

  async store({ stream, key, mimetype }) {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    const savedAt = new Date();
    await db.files.insert({ key, mimetype, savedAt, content: Buffer.concat(chunks) });
    return { key, savedAt };
  },

  async remove(key) {
    await db.files.delete({ key });
  },
});

const upload = createUploader({ storage: databaseStorage() });
const logo = upload.single('logo', { accept: 'image', maxSize: '1mb' });

app.post('/logo', logo, (req, res) => {
  res.json({ savedAt: logo.get(req).savedAt });
});
```

Whatever `store` returns is added to the file, with its type. For a storage that streams, see [the example](../examples/custom-type-and-storage.ts).

## `store(file, { req, signal })`

| `file` property | Meaning |
|---|---|
| `stream` | The content. Its type has already been checked |
| `key` | Where to store it. Always a safe relative path |
| `maxSize` | The stream never gives more bytes than this |
| `mimetype`, `extension` | The type that was found |
| `originalname`, `clientMimetype` | From the client, so do not trust them |

It must:

1. **Read the whole stream**, and resolve only once the file is safely stored.
2. **Reject if the stream fails.** This happens when a file turns out to be too large or the client disconnects. `for await` and `pipeline()` do this for you. `stream.pipe()` does not.
3. **Leave nothing behind when it rejects.** `remove` is only called for files whose `store` resolved.
4. **Never replace an existing file**, unless your users ask for that.

It returns an object with the `key`. You may return a different key, such as a database ID.

`signal` is aborted when the upload fails for any reason. Most storages do not need it, because the stream fails too. Only pass it to a client library if aborting really stops the request there. Otherwise a file could be saved after the library has reported a failure.

The stream has no known size in advance. If your service needs one, collect the content first, as above, and set `maxFileSize`.

## `remove(key)`

Deletes a file. It must succeed if the file is already gone, and reject if deleting failed. If it rejects while a failed upload is being cleaned up, the error is listed in the `UploadError`'s `cleanupErrors`.

## `maxFileSize`

Optional. Rules that allow larger files are refused when the app starts.

## Testing it

The package includes the tests its own storages have to pass. They work with any test runner:

```ts
import { adapterConformance } from 'express-file-wizardry/testing';
import { it } from 'node:test';
import { databaseStorage, db } from './my-storage';

const tests = adapterConformance({
  adapter: databaseStorage(),
  // Returns the content of a stored file, or undefined if there is none.
  read: async (key) => (await db.files.find({ key }))?.content,
});
for (const { name, run } of tests) it(name, run);
```

They store files of up to 11 MB, so give the adapter a limit above that in tests. They check that content is unchanged, that failed uploads leave nothing behind, and that removing a file twice is fine. If your service refuses empty files, add `emptyFiles: false`.
