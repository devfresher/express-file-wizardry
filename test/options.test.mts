import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { UPLOAD_ERROR_STATUS, UploadError, type UploadErrorCode, attachCleanupErrors } from '../dist/errors.js';
import { compileAccept } from '../dist/file-types/accept.js';
import { compileRule, defaultTotalSize } from '../dist/rules/compile.js';
import { assertSafeKey } from '../dist/utils/key.js';
import { parseSize } from '../dist/utils/size.js';

describe('parseSize', () => {
  it('reads numbers and units', () => {
    assert.equal(parseSize(500, 'x'), 500);
    assert.equal(parseSize('1kb', 'x'), 1024);
    assert.equal(parseSize('1.5mb', 'x'), 1572864);
    assert.equal(parseSize('2gb', 'x'), 2 * 1024 ** 3);
  });

  it('rejects anything that would weaken the limit', () => {
    for (const value of [
      0,
      -1,
      0.5,
      NaN,
      Infinity,
      '',
      '5',
      'mb',
      '-5mb',
      '5tb',
      '1e9b',
      '99999999999gb',
      null,
      undefined,
      {},
    ]) {
      assert.throws(() => parseSize(value as never, 'maxSize'), /^TypeError: maxSize must be/, String(value));
    }
  });
});

describe('assertSafeKey', () => {
  it('accepts ordinary keys', () => {
    for (const key of ['a', 'videos/2026/a.mp4', `${randomUUID()}.png`, 'résumé/日本.pdf', '.hidden', 'a..b/c'])
      assert.equal(assertSafeKey(key), key);
  });

  it('rejects anything that could leave the storage folder or break a store', () => {
    const bad = [
      '',
      '/etc/passwd',
      '../a',
      'a/../b',
      'a/..',
      '.',
      './a',
      'a//b',
      'a/',
      'a\\b',
      '..\\a',
      'C:/a',
      'c:a',
      'a\0b',
      'a\nb',
      '.. /a',
      '..../a',
      'a.',
      '\ud800',
      'x'.repeat(1025),
      undefined,
      5,
    ];
    for (const key of bad) {
      assert.throws(
        () => assertSafeKey(key),
        (error) => error instanceof UploadError && error.errorCode === 'INVALID_KEY',
        String(key),
      );
    }
  });
});

describe('compileAccept', () => {
  it('is required, and any must be explicit', () => {
    for (const value of [undefined, null, [], {}, 5]) assert.throws(() => compileAccept(value as never), TypeError);
    for (const value of [['any', 'image'], '*/*', ['*/*']])
      assert.throws(() => compileAccept(value as never), /accept: 'any' on its own/);
    assert.equal(compileAccept('any').any, true);
  });

  it('explains values it does not understand', () => {
    for (const value of ['images', 'jpg', 'font/*', '.', 'toString', '__proto__'])
      assert.throws(() => compileAccept(value as never), /^TypeError: accept: /, value);
  });

  it('removes duplicates and understands aliases', () => {
    assert.deepEqual(
      compileAccept(['image/jpg', '.jpeg', 'IMAGE/JPEG' as 'image/jpeg']).types.map((type) => type.name),
      ['jpeg'],
    );
  });
});

describe('compileRule', () => {
  it('applies safe defaults', () => {
    const { key, accept, ...rule } = compileRule('photos', { accept: 'image' }, true);
    assert.equal(key, undefined);
    assert.equal(accept.any, false);
    assert.deepEqual(rule, {
      field: 'photos',
      maxSize: 10 * 1024 ** 2,
      multiple: true,
      maxFiles: 10,
      optional: false,
      allowEmpty: false,
    });
    assert.equal(defaultTotalSize([compileRule('a', { accept: 'pdf', maxSize: '2mb' }, false)]), 3 * 1024 ** 2);
  });

  it('fails at startup for mistakes, naming the field', () => {
    const bad: [unknown, RegExp][] = [
      [{}, /accept is required/],
      [undefined, /rule object/],
      [{ accept: 'image', maxsize: 5 }, /unknown option 'maxsize'/],
      [{ accept: 'image', maxFiles: 2 }, /unknown option 'maxFiles'/],
      [{ accept: 'image', optional: 'false' }, /optional must be/],
      [{ accept: 'image', maxSize: '5' }, /maxSize must be/],
      [{ accept: 'image', key: 'x' }, /key must be a function/],
    ];
    for (const [rule, message] of bad)
      assert.throws(
        () => compileRule('avatar', rule as never, false),
        (error: Error) => /^Upload field 'avatar': /.test(error.message) && message.test(error.message),
      );
    for (const maxFiles of [0, -1, 1.5, Infinity, '3'])
      assert.throws(() => compileRule('a', { accept: 'image', maxFiles } as never, true), /maxFiles must be/);
    assert.throws(() => compileRule('', { accept: 'image' }, false), /field name/);
  });
});

describe('UploadError', () => {
  it('has a status for every code, and no code property', () => {
    for (const code of Object.keys(UPLOAD_ERROR_STATUS) as UploadErrorCode[]) {
      const error = new UploadError(code);
      assert.equal(error.status, UPLOAD_ERROR_STATUS[code]);
      assert.equal(error.statusCode, error.status);
      assert.equal(error.expose, error.status < 500);
      assert.ok(error.message);
      assert.ok(!('code' in error));
    }
  });

  it('does not leak internal details when serialised', () => {
    const error = new UploadError('STORAGE_FAILED', { field: 'avatar', cause: new Error('bucket secret-bucket denied') });
    attachCleanupErrors(error, [new Error('/srv/private/path')]);
    assert.equal(error.cleanupErrors?.length, 1);
    assert.match(String(error), /^UploadError: The file could not be stored/);
    assert.doesNotMatch(JSON.stringify(error) + error.message, /secret|private/);
  });
});
