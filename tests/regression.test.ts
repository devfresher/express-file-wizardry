import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { v2 as cloudinary } from 'cloudinary';

import { FileWizardry, UploadOptions } from '../dist';
import { PNG, TestServer, png, recordingServer, send, uploadApp } from './helpers';

const single: UploadOptions = { formats: ['image/png'], fieldName: 'file' };
const multiple: UploadOptions = { ...single, multiFile: true };

const servers: TestServer[] = [];
const track = async (server: Promise<TestServer>) => {
  servers.push(await server);
  return server;
};

let root: string;
let directory: string;
const cwd = process.cwd();

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'efw-')));
  directory = path.join(root, 'custom');
  fs.mkdirSync(directory);
  process.chdir(root);
});

afterEach(async () => {
  process.chdir(cwd);
  await Promise.all(servers.splice(0).map((server) => server.close()));
  fs.rmSync(root, { recursive: true, force: true });
});

describe('size limit', () => {
  it('stops an oversized single file instead of storing it first', async () => {
    const app = await track(uploadApp(new FileWizardry().upload({ ...single, maxSize: 1024 })));
    const result = await send(app, [png('big.png', Buffer.alloc(8 << 20))]);

    expect(result.error).toBe('File size exceeds the allowed limit of 1024 bytes.');
    expect(result.code).toBe('LIMIT_FILE_SIZE');
    expect(result.file).toBeUndefined();
  });

  it('accepts a file of exactly maxSize, and a fractional maxSize', async () => {
    const exact = await track(uploadApp(new FileWizardry().upload({ ...single, maxSize: 1024 })));
    expect((await send(exact, [png('a.png', Buffer.alloc(1024))])).error).toBeNull();

    const fractional = await track(uploadApp(new FileWizardry().upload({ ...single, maxSize: 1024.5 })));
    expect((await send(fractional, [png('a.png', Buffer.alloc(1024))])).error).toBeNull();
    expect((await send(fractional, [png('a.png', Buffer.alloc(1025))])).error).toMatch(/exceeds the allowed limit/);
  });
});

describe('disk storage', () => {
  it('leaves nothing behind when a file is too large', async () => {
    const wizard = new FileWizardry('disk', { destination: directory });
    const app = await track(uploadApp(wizard.upload({ ...single, maxSize: 1024 })));

    expect((await send(app, [png('big.png', Buffer.alloc(200_000))])).error).toMatch(/exceeds the allowed limit/);
    expect(fs.readdirSync(directory)).toEqual([]);
  });

  it('removes accepted files when another file is rejected, and keeps the text fields', async () => {
    const wizard = new FileWizardry('disk', { destination: directory });
    const app = await track(uploadApp(wizard.upload(multiple)));
    const result = await send(app, [
      png('good.png'),
      { field: 'file', content: Buffer.from('x'), name: 'bad.txt', type: 'text/plain' },
      { field: 'title', value: 'kept' },
    ]);

    expect(result.error).toMatch(/Invalid file format/);
    expect(result.files).toEqual([]);
    expect(result.body).toEqual({ title: 'kept' });
    expect(fs.readdirSync(directory)).toEqual([]);
  });

  it('keeps both files when two share a name', async () => {
    const wizard = new FileWizardry('disk', { destination: directory });
    const app = await track(uploadApp(wizard.upload(multiple)));

    for (let i = 1; i <= 10; i += 1) {
      await send(app, [png('same.png', Buffer.from('one')), png('same.png', Buffer.from('two'))]);
      expect(fs.readdirSync(directory)).toHaveLength(i * 2);
    }
  });

  it('removes a partial file when the client disconnects', async () => {
    const wizard = new FileWizardry('disk', { destination: directory });
    const app = await track(uploadApp(wizard.upload(single)));

    await new Promise<void>((resolve) => {
      const socket = net.connect(app.port, '127.0.0.1', () => {
        socket.write(
          'POST /upload HTTP/1.1\r\nHost: x\r\nContent-Type: multipart/form-data; boundary=B\r\nContent-Length: 9999999\r\n\r\n' +
            '--B\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n',
        );
        socket.write(Buffer.alloc(300_000));
        setTimeout(() => {
          expect(fs.readdirSync(directory)).toHaveLength(1);
          socket.destroy();
          setTimeout(resolve, 200);
        }, 150);
      });
    });
    expect(fs.readdirSync(directory)).toEqual([]);
  });
});

describe('deleteFile on disk', () => {
  const exists = (name: string) => fs.existsSync(path.join(root, name));

  it('returns a promise', async () => {
    const deletion = new FileWizardry().deleteFile('disk', { path: 'missing.png' });
    expect(deletion).toBeInstanceOf(Promise);
    await deletion;
  });

  it('uses the configured destination', async () => {
    fs.writeFileSync('custom/a.png', 'x');
    await new FileWizardry('disk', { destination: 'custom' }).deleteFile('disk', { path: 'a.png' });
    expect(exists('custom/a.png')).toBe(false);
  });

  it('accepts the path multer reports and the old ../ workaround', async () => {
    const wizard = new FileWizardry('disk', { destination: 'custom' });
    fs.writeFileSync('custom/a.png', 'x');
    await wizard.deleteFile('disk', { path: 'custom/a.png' });
    expect(exists('custom/a.png')).toBe(false);

    fs.writeFileSync('custom/b.png', 'x');
    await wizard.deleteFile('disk', { path: '../custom/b.png' });
    expect(exists('custom/b.png')).toBe(false);
  });

  it('refuses to delete anything outside the upload folder', () => {
    fs.mkdirSync('uploads');
    fs.mkdirSync('uploads-private');
    fs.writeFileSync('victim.txt', 'x');
    fs.writeFileSync('uploads-private/victim.txt', 'x');
    const wizard = new FileWizardry();

    for (const target of ['../victim.txt', path.join(root, 'victim.txt'), '../uploads-private/victim.txt', '.', '']) {
      expect(() => wizard.deleteFile('disk', { path: target })).toThrow('outside the upload folder');
    }
    expect(exists('victim.txt')).toBe(true);
    expect(exists('uploads-private/victim.txt')).toBe(true);
  });
});

describe('S3 storage', () => {
  const s3Server = (status = 200) =>
    track(
      recordingServer((request, res) => {
        res.writeHead(request.method === 'DELETE' && status === 200 ? 204 : status, { ETag: '"etag"' });
        res.end();
      }),
    );
  const options = (server: TestServer, extra = {}) =>
    ({
      bucket: 'media',
      region: 'eu-west-1',
      accessKeyId: 'TESTKEY',
      secretAccessKey: 'test-secret',
      endpoint: server.url,
      s3ForcePathStyle: true,
      maxAttempts: 1,
      ...extra,
    }) as never;

  it('uses the region and credentials it was given', async () => {
    const s3 = await s3Server();
    const app = await track(uploadApp(new FileWizardry('amazons3', options(s3)).upload(single)));
    const result = await send(app, [png()]);

    expect(result.error).toBeNull();
    expect(s3.requests).toHaveLength(1);
    expect(s3.requests[0].headers.authorization).toMatch(/Credential=TESTKEY\/\d+\/eu-west-1\/s3\//);
    expect(s3.requests[0].url).toMatch(/^\/media\/\d+-/);
    expect(result.file).toMatchObject({ bucket: 'media', contentType: 'image/png', size: PNG.length });
  });

  it('keeps public-read by default and lets the ACL be changed', async () => {
    const s3 = await s3Server();
    await send(await track(uploadApp(new FileWizardry('amazons3', options(s3)).upload(single))), [png()]);
    await send(await track(uploadApp(new FileWizardry('amazons3', options(s3, { acl: 'private' })).upload(single))), [
      png(),
    ]);

    expect(s3.requests.map((request) => request.headers['x-amz-acl'])).toEqual(['public-read', 'private']);
  });

  it('rejects half a key pair instead of ignoring it', async () => {
    const s3 = await s3Server();
    expect(() => new FileWizardry('amazons3', options(s3, { secretAccessKey: undefined }))).toThrow(/secretAccessKey/);
  });

  it('does not hang on an empty file', async () => {
    const s3 = await s3Server();
    const app = await track(uploadApp(new FileWizardry('amazons3', options(s3)).upload(single)));
    expect((await send(app, [png('empty.png', Buffer.alloc(0))])).error).toBeNull();
  });

  it('ends the S3 upload when the client disconnects', async () => {
    let closed = false;
    const s3 = await track(
      recordingServer(() => {
        throw new Error('The upload should never complete');
      }),
    );
    const wizard = new FileWizardry('amazons3', options(s3));
    const engine = wizard.getStorage();
    const original = engine._handleFile.bind(engine);
    engine._handleFile = (req, file, callback) =>
      original(req, file, (error, info) => {
        closed = Boolean(error);
        callback(error, info);
      });
    const app = await track(uploadApp(wizard.upload(single)));

    await new Promise<void>((resolve) => {
      const socket = net.connect(app.port, '127.0.0.1', () => {
        socket.write(
          'POST /upload HTTP/1.1\r\nHost: x\r\nContent-Type: multipart/form-data; boundary=B\r\nContent-Length: 9999999\r\n\r\n' +
            '--B\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n',
        );
        socket.write(Buffer.alloc(300_000));
        setTimeout(() => {
          socket.destroy();
          setTimeout(resolve, 200);
        }, 150);
      });
    });
    expect(closed).toBe(true);
  });

  it('deletes with the same client and reports failures', async () => {
    const s3 = await s3Server();
    await new FileWizardry('amazons3', options(s3)).deleteFile('amazons3', { key: 'k.png', Bucket: 'media' });
    expect(s3.requests[0]).toMatchObject({ method: 'DELETE' });
    expect(s3.requests[0].url).toMatch(/^\/media\/k\.png/);
    expect(s3.requests[0].headers.authorization).toContain('Credential=TESTKEY/');

    const failing = await s3Server(403);
    const wizard = new FileWizardry('amazons3', options(failing));
    await expect(wizard.deleteFile('amazons3', { key: 'k.png', Bucket: 'media' })).rejects.toThrow();
  });
});

describe('Cloudinary storage', () => {
  const cloudinaryServer = () =>
    track(
      recordingServer((request, res) => {
        const publicId = /name="public_id"\r\n\r\n([^\r]*)/.exec(request.body)?.[1];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify(
            request.url.endsWith('/destroy')
              ? { result: 'ok' }
              : { public_id: `docs/${publicId}`, secure_url: 'https://cdn.test/a.png', bytes: PNG.length },
          ),
        );
      }),
    );
  const options = (server: TestServer) =>
    ({
      cloud_name: 'my-cloud',
      api_key: 'my-key',
      api_secret: 'my-secret',
      folder: 'docs',
      upload_prefix: server.url,
    }) as never;

  it('uploads with its own settings and leaves the app configuration alone', async () => {
    const api = await cloudinaryServer();
    const app = await track(uploadApp(new FileWizardry('cloudinary', options(api)).upload(single)));
    const result = await send(app, [png('a&type=private.png')]);

    expect(result.error).toBeNull();
    expect(api.requests[0].url).toBe('/v1_1/my-cloud/image/upload');
    expect(api.requests[0].body).toMatch(/name="api_key"\r\n\r\nmy-key/);
    expect(api.requests[0].body).toMatch(/name="folder"\r\n\r\ndocs/);
    expect(api.requests[0].body).toMatch(/name="public_id"\r\n\r\n\d+-[^&\r]+\r\n/);
    expect(result.file).toMatchObject({ path: 'https://cdn.test/a.png', size: PNG.length });
    expect(result.file?.filename).toMatch(/^docs\//);

    expect(cloudinary.config().cloud_name).toBe('host-cloud');
    expect(cloudinary.config().folder).toBeUndefined();
  });

  it('removes accepted files when another file is rejected', async () => {
    const api = await cloudinaryServer();
    const app = await track(uploadApp(new FileWizardry('cloudinary', options(api)).upload(multiple)));
    await send(app, [png(), { field: 'file', content: Buffer.from('x'), name: 'bad.txt', type: 'text/plain' }]);

    expect(api.requests.map((request) => request.url)).toEqual([
      '/v1_1/my-cloud/image/upload',
      '/v1_1/my-cloud/image/destroy',
    ]);
  });

  it('deletes with its own settings', async () => {
    const api = await cloudinaryServer();
    await new FileWizardry('cloudinary', options(api)).deleteFile('cloudinary', { public_id: 'docs/a' });
    expect(api.requests[0].url).toBe('/v1_1/my-cloud/image/destroy');
    expect(api.requests[0].body).toMatch(/name="public_id"\r\n\r\ndocs\/a/);
  });
});
