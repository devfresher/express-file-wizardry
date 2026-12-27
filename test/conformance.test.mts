import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { type StorageAdapter, disk, memory } from '../dist/index.js';
import { adapterConformance } from '../dist/testing/index.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'conformance-'));
after(() => fs.rmSync(directory, { recursive: true, force: true }));

const readFile = async (key: string) => {
  const file = path.join(directory, key);
  return fs.existsSync(file) ? fs.readFileSync(file) : undefined;
};

describe('built-in storage', () => {
  const suites = [
    adapterConformance({ adapter: memory(), read: async (_key, stored) => stored?.buffer }),
    adapterConformance({ adapter: disk({ directory }), read: readFile }),
  ];
  for (const { name, run } of suites.flat()) it(name, run);
});

describe('the suite itself', () => {
  /** Runs every test against a faulty adapter and returns the names of those that failed. */
  const failures = async (change: (good: StorageAdapter) => Partial<StorageAdapter>) => {
    const good: StorageAdapter = disk({ directory });
    const failed: string[] = [];
    for (const { name, run } of adapterConformance({ adapter: { ...good, ...change(good) }, read: readFile })) {
      await run().catch(() => failed.push(name.replace('disk: ', '')));
    }
    return failed.join('\n');
  };

  it('catches faulty adapters', async () => {
    assert.equal(await failures(() => ({})), '');
    assert.match(await failures(() => ({ remove: async () => {} })), /removes a file/);
    assert.match(
      await failures((good) => ({
        async remove(key) {
          if (!(await readFile(key))) throw new Error('not found');
          await good.remove(key);
        },
      })),
      /^removes a file, and accepts that it is already gone$/,
    );
    const partial = await failures(() => ({
      async store({ stream, key }) {
        const file = path.join(directory, key);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '');
        for await (const chunk of stream) fs.appendFileSync(file, chunk as Buffer);
        return { key };
      },
    }));
    assert.equal(partial.match(/leaves nothing behind/g)?.length, 3);
    assert.doesNotMatch(partial, /stores a file/);
  });
});
