import assert from 'node:assert/strict';
import { it } from 'node:test';
import { azure } from '../dist/storage/azure.js';

it('azure rejects mistakes in its options', () => {
  const container = { containerName: 'c', getBlockBlobClient() {} };
  assert.equal(azure({ container } as never).name, 'azure');
  const bad: [object, RegExp][] = [
    [{}, /container must be/],
    [{ container: 'uploads' }, /container must be/],
    [{ container, bucket: 'x' }, /unknown option 'bucket'/],
    [{ container, overwrite: 'no' }, /overwrite must be/],
    [{ container, params: { conditions: {} } }, /unknown option 'conditions'/],
    [{ container, params: { blobHTTPHeaders: { blobContentType: 'text/html' } } }, /cannot contain blobContentType/],
  ];
  for (const [options, message] of bad) assert.throws(() => azure(options as never), message);
});
