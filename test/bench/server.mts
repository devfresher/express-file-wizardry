// The server side of the benchmark. Runs in its own process, so its memory can be measured alone.
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import multer from 'multer';
import { unlink } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { createUploader, disk, memory } from '../../dist/index.js';

export interface Setup {
  library: 'multer' | 'wizardry';
  storage: 'memory' | 'disk';
  directory: string;
  files: number;
  size: number;
  limit: number;
}

const setup = JSON.parse(process.argv[2] as string) as Setup;
const { library, storage, directory, files, size, limit } = setup;
const uploadRoot = resolve(directory);

const middleware = (): RequestHandler => {
  if (library === 'multer') {
    const upload = multer({
      storage: storage === 'disk' ? multer.diskStorage({ destination: directory }) : multer.memoryStorage(),
      limits: { fileSize: limit, files },
    });
    return files === 1 ? upload.single('file') : upload.array('file', files);
  }
  const upload = createUploader({ storage: storage === 'disk' ? disk({ directory }) : memory() });
  return files === 1
    ? upload.single('file', { accept: 'image', maxSize: limit })
    : upload.array('file', { accept: 'image', maxSize: limit, maxFiles: files });
};

let peak = 0;
let sampler: NodeJS.Timeout | undefined;
const sample = () => {
  peak = Math.max(peak, process.memoryUsage.rss());
};

const app = express();
app.post('/', middleware(), async (req, res, next) => {
  try {
    const rawFiles = req.file ? [req.file] : req.files;
    const received = rawFiles == null ? [] : Array.isArray(rawFiles) ? rawFiles : null;
    if (
      received == null ||
      received.some(
        (file) =>
          typeof file !== 'object' ||
          file == null ||
          typeof (file as Express.Multer.File).size !== 'number' ||
          (storage === 'disk' && typeof (file as Express.Multer.File).path !== 'string'),
      )
    ) {
      throw new Error('malformed upload');
    }
    if (received.length !== files || received.some((file) => file.size !== size)) {
      throw new Error('unexpected upload');
    }
    if (sampler) sample();
    // The same removal for both libraries.
    if (storage === 'disk') {
      await Promise.all(
        received.map((file) => {
          const candidate = resolve(uploadRoot, file.path);
          const rel = relative(uploadRoot, candidate);
          if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
            throw new Error('invalid upload path');
          }
          return unlink(candidate);
        }),
      );
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});
const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  res.status(500).send(String(error));
};
app.use(onError);

const server = http.createServer(app);
server.listen(0, '127.0.0.1', () => process.send?.((server.address() as AddressInfo).port));

process.on('message', (message) => {
  if (message === 'start') {
    globalThis.gc?.();
    peak = process.memoryUsage.rss();
    sampler = setInterval(sample, 5);
    process.send?.('started');
  } else if (message === 'stop') {
    sample();
    clearInterval(sampler);
    sampler = undefined;
    process.send?.(peak);
  }
});
process.on('disconnect', () => process.exit());
