import assert from 'assert/strict';
import { randomBytes, randomUUID } from 'crypto';
import type { Request } from 'express';
import { Readable } from 'stream';
import { setTimeout as wait } from 'timers/promises';
import { KB, MB } from '../constants';
import type { IncomingFile, StorageAdapter } from '../storage/types';

export interface ConformanceOptions<Stored extends object> {
  adapter: StorageAdapter<Stored>;
  /**
   * Reads a file back from storage, not through the adapter. Returns undefined if there is no such
   * file. `stored` is what `store` returned, and is missing when the file should not exist.
   */
  read(key: string, stored?: { key: string } & Stored): Promise<Buffer | undefined>;
  /** Set to false for a service that refuses files of 0 bytes. Default: true. */
  emptyFiles?: boolean;
}

export interface ConformanceTest {
  name: string;
  run(): Promise<void>;
}

const PIECE_BYTES = 64 * KB;
const LARGE = 11 * MB + 7;
const TIMEOUT_MS = 30_000;

const inPieces = function* (content: Buffer, size: number): Generator<Buffer> {
  for (let at = 0; at < content.length; at += size) yield content.subarray(at, at + size);
};

const incoming = (stream: Readable, key = `conformance/${randomUUID()}.bin`): IncomingFile => ({
  fieldname: 'file',
  originalname: '../../client name.html',
  mimetype: 'application/octet-stream',
  clientMimetype: 'text/html',
  extension: '.bin',
  verification: 'none',
  stream,
  key,
  maxSize: 64 * MB,
});

const context = (signal: AbortSignal = new AbortController().signal) => ({ req: {} as Request, signal });

const settle = async <T>(work: Promise<T>): Promise<PromiseSettledResult<T>> => {
  const timer = new AbortController();
  const timeout = wait(TIMEOUT_MS, undefined, { signal: timer.signal }).then(() => {
    throw new assert.AssertionError({ message: `the storage did not finish within ${TIMEOUT_MS / 1000} seconds` });
  });
  timeout.catch(() => {});
  try {
    return await Promise.race([Promise.allSettled([work]).then(([result]) => result), timeout]);
  } finally {
    timer.abort();
  }
};

/**
 * Tests that every storage adapter should pass. They work with any test runner:
 *
 * ```ts
 * for (const { name, run } of adapterConformance({ adapter, read })) test(name, run);
 * ```
 */
export const adapterConformance = <Stored extends object>({
  adapter,
  read,
  emptyFiles = true,
}: ConformanceOptions<Stored>): ConformanceTest[] => {
  const store = async (content: Buffer, pieceSize = PIECE_BYTES, key?: string) => {
    const file = incoming(Readable.from(inPieces(content, pieceSize), { objectMode: false }), key);
    const result = await settle(adapter.store(file, context()));
    if (result.status === 'rejected') throw result.reason;
    assert.equal(typeof result.value?.key, 'string', 'store must return the key');
    assert.notEqual(result.value.key, '', 'store must return the key');
    return result.value;
  };

  const assertStored = async (content: Buffer, stored: { key: string } & Stored): Promise<void> => {
    const found = await read(stored.key, stored);
    assert.ok(found, 'the file is not in storage');
    assert.ok(found.equals(content), 'the stored file differs from what was sent');
  };

  const assertGone = async (key: string): Promise<void> => {
    // Not assert.equal: it would try to print the whole file.
    assert.ok((await read(key)) === undefined, 'the file is still in storage');
  };

  /** Fails an upload after `after` bytes, as a file that is too large or a lost connection would. */
  const interrupt = async (after: number): Promise<void> => {
    const controller = new AbortController();
    const failure = new Error('interrupted');
    const content = randomBytes(after);
    const stream = Readable.from(
      (async function* () {
        yield* inPieces(content, PIECE_BYTES);
        await wait(20);
        controller.abort(failure);
        throw failure;
      })(),
      { objectMode: false },
    );
    const file = incoming(stream);
    const result = await settle(adapter.store(file, context(controller.signal)));
    assert.equal(result.status, 'rejected', 'store must reject when the stream fails');
    await assertGone(file.key);
  };

  const tests: ConformanceTest[] = [
    ...[...(emptyFiles ? [0] : []), 1, 5000, 5 * MB, LARGE].map((size) => ({
      name: `stores a file of ${size} bytes unchanged`,
      async run() {
        const content = randomBytes(size);
        const stored = await store(content);
        await assertStored(content, stored);
        await adapter.remove(stored.key);
      },
    })),
    {
      name: 'stores a file that arrives in tiny pieces',
      async run() {
        const content = randomBytes(3000);
        const stored = await store(content, 7);
        await assertStored(content, stored);
        await adapter.remove(stored.key);
      },
    },
    {
      name: 'accepts keys with folders, spaces and other alphabets',
      async run() {
        const content = randomBytes(100);
        const stored = await store(content, 100, `conformance/${randomUUID()}/a b+c (1) %20 & é 日本.txt`);
        await assertStored(content, stored);
        await adapter.remove(stored.key);
        await assertGone(stored.key);
      },
    },
    {
      name: 'keeps files stored at the same time apart',
      async run() {
        const contents = Array.from({ length: 8 }, (_, i) => randomBytes(1000 + i));
        const stored = await Promise.all(contents.map((content) => store(content)));
        assert.equal(new Set(stored.map(({ key }) => key)).size, contents.length, 'keys must be unique');
        await Promise.all(stored.map((file, i) => assertStored(contents[i] as Buffer, file)));
        await Promise.all(stored.map(({ key }) => adapter.remove(key)));
      },
    },
    { name: 'leaves nothing behind when an upload fails at the start', run: () => interrupt(0) },
    { name: 'leaves nothing behind when an upload fails early', run: () => interrupt(5000) },
    { name: 'leaves nothing behind when a large upload fails', run: () => interrupt(LARGE) },
    {
      name: 'removes a file, and accepts that it is already gone',
      async run() {
        const { key } = await store(randomBytes(100));
        await adapter.remove(key);
        await assertGone(key);
        await adapter.remove(key);
      },
    },
  ];
  return tests.map(({ name, run }) => ({ name: `${adapter.name}: ${name}`, run }));
};
