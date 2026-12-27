import assert from 'node:assert/strict';
import { it } from 'node:test';
import { HEAD_BYTES } from '../dist/constants.js';
import { compileAccept } from '../dist/file-types/accept.js';
import { detect } from '../dist/file-types/detect.js';
import { resolveType } from '../dist/file-types/resolve.js';
import { RISKY, SIGNED, UNSIGNED } from './fixtures.mts';

/** Repeatable random numbers, so a failure can be reproduced from its seed. */
const generator = (seed: number) => () => {
  seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
  return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
};

const rules = [
  compileAccept(['image', 'video', 'audio', 'document', 'spreadsheet', 'archive', 'csv']),
  compileAccept('any'),
];
const check = (content: Buffer) => {
  for (const rule of rules) resolveType(content, { filename: 'a.csv', mimetype: 'text/csv' }, rule);
};

it('survives random, truncated and corrupted files', () => {
  const samples = Object.values({ ...SIGNED, ...UNSIGNED, ...RISKY });
  for (let seed = 1; seed <= 20_000; seed += 1) {
    const random = generator(seed);
    const pick = (max: number) => Math.floor(random() * max);
    const content = Buffer.from(samples[pick(samples.length)] as Buffer).subarray(0, 1 + pick(600));
    for (let changes = pick(12); changes > 0; changes -= 1) content[pick(content.length)] = pick(256);
    try {
      check(content);
    } catch (error) {
      assert.fail(`seed ${seed}: ${String(error)}`);
    }
  }
});

it('stays fast on input built to be slow', () => {
  const fill = (unit: string) => Buffer.from(unit.repeat(HEAD_BYTES), 'latin1').subarray(0, HEAD_BYTES);
  const hostile = [
    '<',
    '<!--',
    '<!---->',
    '<?xml ?>',
    ' ',
    '<!doctype ',
    '<a:',
    'PK\x03\x04',
    '\xff\xfb',
    '\x1aE\xdf\xa3',
    '<svg',
    '\xff\xfe<',
  ].map(fill);
  for (const content of hostile) {
    // The fastest run, because a busy machine can only make the others slower.
    const times = Array.from({ length: 50 }, () => {
      const start = performance.now();
      check(content);
      return performance.now() - start;
    });
    const fastest = Math.min(...times);
    assert.ok(fastest < 10, `${JSON.stringify(content.toString('latin1', 0, 8))} took ${fastest.toFixed(1)}ms`);
  }
});

it('only looks at the first 4100 bytes', () => {
  const large = Buffer.concat([Buffer.alloc(HEAD_BYTES, 'a'), Buffer.from('\0\0<svg>')]);
  assert.deepEqual(detect(large), detect(large.subarray(0, HEAD_BYTES)));
});
