import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dispositionFor } from '../dist/storage/disposition.js';
import { s3 } from '../dist/storage/s3.js';
import { ALL_TYPES } from '../dist/file-types/registry.js';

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

it('only files that are safe to open in a browser are not made downloads', () => {
  const inline = ALL_TYPES.filter(({ mime }) => !dispositionFor(mime)).map(({ mime }) => mime);
  for (const mime of inline) assert.match(mime, /^(?:image\/(?!svg)|audio\/|video\/|application\/pdf$|text\/plain$)/);
  for (const mime of ['image/png', 'image/x-icon', 'audio/mpeg', 'video/mp4', 'application/pdf', 'text/plain'])
    assert.ok(inline.includes(mime), mime);
  const downloads = ['text/html', 'TEXT/HTML', 'image/svg+xml', 'image/svg', 'application/xhtml+xml', 'text/javascript1.5'];
  downloads.push('multipart/x-mixed-replace', 'text/xml-external-parsed-entity', 'application/xml-dtd', 'message/rfc822');
  downloads.push('unknown/unknown', 'application/octet-stream', 'application/zip', 'video/x+xml', 'text/csv');
  for (const mime of downloads) assert.equal(dispositionFor(mime), 'attachment', mime);
});

it('an app can name its downloads, but not open them in the browser', () => {
  const named = 'attachment; filename="report"';
  assert.equal(dispositionFor('text/html', named), named);
  assert.equal(dispositionFor('text/html', 'inline'), 'attachment');
  assert.equal(dispositionFor('text/html', 'attachments'), 'attachment');
  assert.equal(dispositionFor('image/png', 'inline'), 'inline');
});
