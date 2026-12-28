// Installs the packed package in an empty project, the way a user would, and checks what they get:
// that it loads from CommonJS, ES modules and TypeScript, and that it stays within its budgets.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BUDGET = { installedBytes: 1024 ** 2, packages: 9, loadRatio: 2, uploadMemoryMb: 128 };

const root = path.resolve(import.meta.dirname, '..');
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'check-package-'));
const node = (...args) => execFileSync(process.execPath, args, { cwd: project, encoding: 'utf8' }).trim();
const npm = (...args) => execFileSync('npm', args, { cwd: project, encoding: 'utf8', shell: process.platform === 'win32' });
const write = (name, content) => fs.writeFileSync(path.join(project, name), content);
const report = (label, value, limit) => {
  const ok = limit === undefined || value <= limit;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${value}${limit === undefined ? '' : ` (budget ${limit})`}`);
  if (!ok) process.exitCode = 1;
};

try {
  const [packed] = JSON.parse(npm('pack', root, '--json', '--ignore-scripts'));
  const extra = packed.files
    .map((file) => file.path)
    .filter((name) => !/^(dist\/|package\.json$|README\.md$|LICENSE$)/.test(name));
  assert.deepEqual(extra, [], 'unexpected files in the package');

  write('package.json', '{"name":"check","private":true}');
  // Express is left out here, because every user already has it.
  npm('install', `./${packed.filename}`, '--ignore-scripts', '--no-audit', '--no-fund', '--legacy-peer-deps');
  const modules = path.join(project, 'node_modules');
  const entries = fs.readdirSync(modules, { recursive: true, withFileTypes: true });
  const isPackage = (entry) =>
    entry.name === 'package.json' && /node_modules[\\/](@[^\\/]+[\\/])?[^\\/]+$/.test(entry.parentPath);
  report('packages', entries.filter(isPackage).length, BUDGET.packages);
  const bytes = entries
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + fs.statSync(path.join(entry.parentPath, entry.name)).size, 0);
  report('installed bytes', bytes, BUDGET.installedBytes);

  // Compared with multer in the same run, because milliseconds depend on the machine. The fastest of
  // several runs is used, because other work on the machine can only make a run slower.
  const loadTime = (name) =>
    Number(node('-e', `const s = performance.now(); require('${name}'); console.log(performance.now() - s)`));
  const loads = Array.from({ length: 15 }, () => [loadTime('express-file-wizardry'), loadTime('multer')]);
  const [own, multer] = [0, 1].map((index) => Math.min(...loads.map((pair) => pair[index])));
  console.log(`     load time: ${own.toFixed(1)}ms, of which multer: ${multer.toFixed(1)}ms`);
  report('load time compared with multer alone', Number((own / multer).toFixed(2)), BUDGET.loadRatio);

  write(
    'both.mjs',
    `
    import { createRequire } from 'node:module';
    import { UploadError, createUploader, defineFileType, disk, memory } from 'express-file-wizardry';
    const required = createRequire(import.meta.url)('express-file-wizardry');
    if (required.UploadError !== UploadError) throw new Error('import and require give different classes');
    createUploader({ storage: disk({ directory: 'x' }) }).single('a', { accept: 'image' });
    if (![defineFileType, memory].every((value) => typeof value === 'function')) throw new Error('missing exports');
  `,
  );
  node('both.mjs');
  node(
    '-e',
    `require('express-file-wizardry/testing'); require('express-file-wizardry/cloudinary'); require('express-file-wizardry/azure')`,
  );
  const missing = node('-e', `try { require('express-file-wizardry/s3'); } catch (error) { console.log(error.message); }`);
  assert.match(missing, /^Cannot find module '@aws-sdk/, 'the S3 packages must stay optional');
  report('import and require', 'same module');

  npm(
    'install',
    'express@5',
    '@types/express@5',
    '@types/node@22',
    'typescript@5',
    '@aws-sdk/client-s3@3',
    '@aws-sdk/lib-storage@3',
    'cloudinary@2',
    '@azure/storage-blob@12',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
  );
  const source = `
    import express from 'express';
    import { S3Client } from '@aws-sdk/client-s3';
    import { ContainerClient } from '@azure/storage-blob';
    import { v2 } from 'cloudinary';
    import { createUploader } from 'express-file-wizardry';
    import { azure } from 'express-file-wizardry/azure';
    import { cloudinary } from 'express-file-wizardry/cloudinary';
    import { s3 } from 'express-file-wizardry/s3';
    import { adapterConformance } from 'express-file-wizardry/testing';
    class AppError extends Error {
      constructor(message: string, readonly status: number, readonly code: string) { super(message); }
    }
    const storage = s3({ client: new S3Client({}), bucket: 'media' });
    const media = createUploader({
      storage,
      onError: (error) => new AppError(error.message, error.status, error.errorCode),
    }).single('file', { accept: 'video' });
    express().post('/media', media, (req, res) => { res.json(media.get(req).bucket.length); });
    express().post('/legacy', media, (req, res) => {
      const files = Array.isArray(req.files) ? req.files : Object.values(req.files ?? {}).flat();
      const buffer: Buffer | undefined = req.file?.buffer;
      res.json([req.file?.path, req.file?.size, buffer?.length, files.length]);
    });
    adapterConformance({ adapter: storage, read: async () => undefined });
    const scan = createUploader({ storage: azure({ container: new ContainerClient('https://x.test/uploads') }) }).single('scan', { accept: 'pdf' });
    express().post('/scan', scan, (req, res) => { res.json(scan.get(req).container.length); });
    const photo = createUploader({ storage: cloudinary({ client: v2 }) }).single('photo', { accept: 'image' });
    express().post('/photo', photo, (req, res) => { res.json(photo.get(req).url.length); });
    const avatar = createUploader().single('avatar', { accept: 'image', maxSize: '5mb' });
    express().post('/:id', avatar, (req, res) => { res.json({ id: req.params.id, size: avatar.get(req).buffer.length }); });
  `;
  write('esm.mts', source);
  write('cjs.cts', source);
  const compile = (file, module, resolution, ...options) =>
    node(
      'node_modules/typescript/bin/tsc',
      '--noEmit',
      '--strict',
      '--target',
      'es2022',
      '--esModuleInterop',
      '--module',
      module,
      '--moduleResolution',
      resolution,
      ...options,
      file,
    );

  for (const [file, module, resolution] of [
    ['esm.mts', 'nodenext', 'nodenext'],
    ['cjs.cts', 'nodenext', 'nodenext'],
    ['esm.mts', 'esnext', 'bundler'],
    ['cjs.cts', 'commonjs', 'node10'],
  ]) {
    compile(file, module, resolution);
    report(`TypeScript ${file} with ${resolution}`, 'compiles');
  }
  compile('esm.mts', 'nodenext', 'nodenext', '--types', 'node');
  report('TypeScript with a limited types list', 'compiles');

  // The oldest TypeScript whose users can read these types, and the newest. The oldest needs
  // skipLibCheck, because today's @types/node and Express types no longer compile on it.
  for (const [version, options] of [
    ['5.0', ['--skipLibCheck']],
    ['latest', []],
  ]) {
    npm('install', `typescript@${version}`, '--ignore-scripts', '--no-audit', '--no-fund');
    compile('esm.mts', 'nodenext', 'nodenext', '--types', 'node', ...options);
    report(`TypeScript ${node('node_modules/typescript/bin/tsc', '--version').slice(8)}`, 'compiles');
  }
  npm('install', 'typescript@5', '--ignore-scripts', '--no-audit', '--no-fund');

  npm('install', '@types/multer@2', '--ignore-scripts', '--no-audit', '--no-fund');
  compile('esm.mts', 'nodenext', 'nodenext');
  report('TypeScript next to @types/multer', 'compiles');

  write(
    'server.mjs',
    `
    import express from 'express';
    import fs from 'node:fs';
    import { createUploader, disk } from 'express-file-wizardry';
    const storage = disk({ directory: 'stored' });
    const video = createUploader({ storage }).single('video', { accept: 'video', maxSize: '2gb' });
    const app = express().post('/', video, (req, res) => { res.json({ size: video.get(req).size }); fs.rmSync(video.get(req).path); });
    let peak = 0;
    const server = app.listen(0, '127.0.0.1', () => {
      const before = process.memoryUsage().rss;
      setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss - before); }, 20).unref();
      process.send(server.address().port);
      process.on('message', () => process.send(peak));
    });
  `,
  );
  write(
    'client.mjs',
    `
    import { fork } from 'node:child_process';
    import { once } from 'node:events';
    import http from 'node:http';
    import { Readable } from 'node:stream';
    import { pipeline } from 'node:stream/promises';
    const server = fork('./server.mjs');
    const [port] = await once(server, 'message');
    const SIZE = 1024 ** 3, block = Buffer.alloc(1024 ** 2);
    const start = Buffer.from([0, 0, 0, 20, ...Buffer.from('ftypisom'), 0, 0, 0, 0, ...Buffer.from('isom')]);
    function* body() {
      yield Buffer.from('--b\\r\\nContent-Disposition: form-data; name="video"; filename="a.mp4"\\r\\nContent-Type: video/mp4\\r\\n\\r\\n');
      yield start;
      for (let left = SIZE - start.length; left > 0; left -= block.length) yield block.subarray(0, Math.min(left, block.length));
      yield Buffer.from('\\r\\n--b--\\r\\n');
    }
    const request = http.request({ port, host: '127.0.0.1', method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=b' } });
    const response = once(request, 'response');
    await pipeline(Readable.from(body()), request);
    let text = '';
    for await (const chunk of (await response)[0]) text += chunk;
    if (JSON.parse(text).size !== SIZE) throw new Error('unexpected response: ' + text);
    server.send('peak');
    const [peak] = await once(server, 'message');
    server.kill();
    console.log(Math.round(peak / 1024 ** 2));
  `,
  );
  // Garbage collection makes a single run vary by about 40mb.
  const peaks = [1, 2, 3].map(() => Number(node('client.mjs'))).sort((x, y) => x - y);
  report('memory growth for a 1gb upload, mb', peaks[1], BUDGET.uploadMemoryMb);
} finally {
  fs.rmSync(project, { recursive: true, force: true });
}
