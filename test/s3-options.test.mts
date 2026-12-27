import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dispositionFor } from '../dist/storage/disposition.js';
import { s3 } from '../dist/storage/s3.js';
import { ALL_TYPES } from '../dist/types/registry.js';

const client = { send() {} } as never;

it('s3 rejects mistakes in its options', () => {
  assert.equal(s3({ client, bucket: 'b' }).name, 's3');
  const bad: [object, RegExp][] = [
    [{ bucket: 'b' }, /client must be/],
    [{ client }, /bucket is required/],
    [{ client, bucket: 'b', region: 'x' }, /unknown option 'region'/],
    [{ client, bucket: 'b', overwrite: 'no' }, /overwrite must be/],
    [{ client, bucket: 'b', params: { ContentType: 'text/html' } }, /cannot contain ContentType/],
  ];
  for (const [options, message] of bad) assert.throws(() => s3(options as never), message);
});

it('only files a browser could run are made downloads', () => {
  const active = ALL_TYPES.filter(({ mime }) => dispositionFor(mime)).map(({ name }) => name);
  assert.deepEqual(active.sort(), ['html', 'javascript', 'svg', 'xml']);
  for (const mime of ['application/xhtml+xml', 'text/xsl', 'application/xslt+xml', 'application/rss+xml', 'TEXT/HTML'])
    assert.equal(dispositionFor(mime), 'attachment', mime);
});
