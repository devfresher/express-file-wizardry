// Compares express-file-wizardry with plain Multer: npm run bench
// Add --quick for a short run that only checks the benchmark works.
import { execFileSync, fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { SIGNED } from '../fixtures.mts';
import { MULTIPART, fileHeader, raw } from '../server.mts';
import type { Setup } from './server.mts';

const KB = 1024;
const MB = 1024 ** 2;
const quick = process.argv.includes('--quick');
const ROUNDS = quick ? 1 : 5;
const CONCURRENCY = 4;
const LIMIT = 10 * MB;
const CASES = [
  { name: '1 × 64 KB', files: 1, size: 64 * KB, requests: 1000 },
  { name: '1 × 8 MB', files: 1, size: 8 * MB, requests: 60 },
  { name: '10 × 256 KB', files: 10, size: 256 * KB, requests: 150 },
];
const LIBRARIES = ['multer', 'wizardry'] as const;
const STORAGES = ['memory', 'disk'] as const;

interface Result {
  perSecond: number;
  latencies: number[];
  memory: number;
}

const require = createRequire(import.meta.url);
const version = (name: string): string => require(`${name}/package.json`).version as string;

const body = (files: number, size: number): Buffer => {
  const content = Buffer.alloc(size, 0x5a);
  (SIGNED.png as Buffer).copy(content);
  return raw(...Array.from({ length: files }, (_, i): [string, Buffer] => [fileHeader('file', `${i}.png`), content]));
};

const send = (agent: http.Agent, port: number, content: Buffer): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = http.request(
      {
        agent,
        host: '127.0.0.1',
        port,
        method: 'POST',
        headers: { 'content-type': MULTIPART, 'content-length': content.length },
      },
      (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('error', reject);
        response.on('end', () =>
          response.statusCode === 204 ? resolve() : reject(new Error(`${response.statusCode}: ${text}`)),
        );
      },
    );
    request.on('error', reject);
    request.end(content);
  });

const load = async (agent: http.Agent, port: number, content: Buffer, requests: number): Promise<number[]> => {
  const latencies: number[] = [];
  let next = 0;
  const worker = async () => {
    while (next < requests) {
      next += 1;
      const start = performance.now();
      await send(agent, port, content);
      latencies.push(performance.now() - start);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return latencies;
};

const measure = async (setup: Omit<Setup, 'directory' | 'limit'>, content: Buffer, requests: number): Promise<Result> => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'file-wizardry-bench-'));
  const server = fork(
    path.join(import.meta.dirname, 'server.mts'),
    [JSON.stringify({ ...setup, directory, limit: LIMIT })],
    {
      execArgv: ['--expose-gc'],
      env: { ...process.env, NODE_ENV: 'production' },
    },
  );
  const exited = once(server, 'exit').then(([code]) => {
    throw new Error(`the benchmark server stopped with ${code}`);
  });
  exited.catch(() => {});
  const reply = async <T,>(message?: string): Promise<T> => {
    const answer = once(server, 'message');
    if (message) server.send(message);
    const [value] = await Promise.race([answer, exited]);
    return value as T;
  };
  const agent = new http.Agent({ keepAlive: true, maxSockets: CONCURRENCY });
  try {
    const port = await reply<number>();
    await load(agent, port, content, Math.ceil(requests / 5));
    await reply('start');
    const start = performance.now();
    const latencies = await load(agent, port, content, requests);
    const elapsed = performance.now() - start;
    const memory = await reply<number>('stop');
    return { perSecond: (requests / elapsed) * 1000, latencies, memory };
  } finally {
    agent.destroy();
    const gone = server.exitCode === null && server.signalCode === null ? once(server, 'exit') : undefined;
    server.kill();
    await gone;
    rmSync(directory, { recursive: true, force: true });
  }
};

const percentile = (values: number[], share: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)] as number;
};

const command = (name: string, ...args: string[]): string | undefined => {
  try {
    return execFileSync(name, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
};
const cpu =
  os.cpus()[0]?.model ||
  (process.platform === 'darwin' ? command('sysctl', '-n', 'machdep.cpu.brand_string') : undefined) ||
  'unknown CPU';
const commit = command('git', 'rev-parse', '--short', 'HEAD') ?? 'unknown commit';
console.log('# express-file-wizardry compared with Multer\n');
console.log(`- Hardware: ${cpu}, ${os.availableParallelism()} cores, ${Math.round(os.totalmem() / 1024 ** 3)} GB RAM`);
console.log(`- System: ${os.type()} ${os.release()} ${os.arch()}`);
console.log(`- Node.js: ${process.version}`);
console.log(
  `- Packages: express-file-wizardry ${version('../..')} (${commit}), multer ${version('multer')}, express ${version('express')}`,
);
console.log(
  `- Method: ${ROUNDS} round(s) per case, ${CONCURRENCY} concurrent requests, each measurement in a fresh server process after a warm-up of 20%. The order of the libraries alternates. Throughput and memory are the median of the rounds; latency is pooled over all rounds. Memory is the server's peak resident memory during the measured requests.\n`,
);
console.log('| Storage | Case | Library | Uploads/s | Median ms | p95 ms | Peak memory MB |');
console.log('|---|---|---|---:|---:|---:|---:|');

for (const storage of STORAGES) {
  for (const { name, files, size, requests: full } of CASES) {
    const requests = quick ? 8 : full;
    const content = body(files, size);
    const results: Record<Setup['library'], Result[]> = { multer: [], wizardry: [] };
    for (let round = 0; round < ROUNDS; round += 1) {
      const order = round % 2 === 0 ? LIBRARIES : [...LIBRARIES].reverse();
      for (const library of order)
        results[library].push(await measure({ library, storage, files, size }, content, requests));
    }
    for (const library of LIBRARIES) {
      const runs = results[library];
      const latencies = runs.flatMap((run) => run.latencies);
      const cells = [
        storage,
        name,
        library === 'multer' ? 'Multer' : 'File Wizardry',
        percentile(
          runs.map((run) => run.perSecond),
          0.5,
        ).toFixed(0),
        percentile(latencies, 0.5).toFixed(2),
        percentile(latencies, 0.95).toFixed(2),
        (
          percentile(
            runs.map((run) => run.memory),
            0.5,
          ) / MB
        ).toFixed(1),
      ];
      console.log(`| ${cells.join(' | ')} |`);
    }
  }
}
