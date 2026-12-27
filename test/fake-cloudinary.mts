import express from 'express';
import multer from 'multer';
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const MB = 1024 ** 2;

export interface Asset {
  content: Buffer;
  params: Record<string, string>;
}

/**
 * A stand-in for Cloudinary's upload API, following its documentation: it checks signatures, puts
 * parts together, returns the older asset when overwriting is off, and refuses empty files.
 */
export const startFakeCloudinary = async (cloud: string, apiKey: string, secret: string) => {
  /** Stored assets by `resource type/delivery type/public ID`. */
  const assets = new Map<string, Asset>();
  const partial = new Map<string, Buffer[]>();
  const requests: { action: string; bytes: number; range?: string }[] = [];
  /** Set to answer the next requests in some broken way. */
  const control: { respond?: (req: express.Request, res: express.Response) => void } = {};

  const app = express();
  app.post(`/v1_1/${cloud}/:resourceType/:action`, multer().any(), (req, res) => {
    const { resourceType, action } = req.params as Record<string, string>;
    const file = (req.files as Express.Multer.File[] | undefined)?.[0];
    const params = { ...(req.body as Record<string, string>) };
    const range = req.get('content-range');
    requests.push({ action: action as string, bytes: file?.size ?? 0, ...(range && { range }) });
    if (control.respond) return control.respond(req, res);

    const fail = (status: number, message: string) => void res.status(status).json({ error: { message } });
    const { signature, api_key, ...signed } = params;
    const text = Object.keys(signed)
      .sort()
      .map((name) => `${name}=${signed[name]}`)
      .join('&');
    if (
      api_key !== apiKey ||
      signature !==
        createHash('sha256')
          .update(text + secret)
          .digest('hex')
    )
      return fail(401, 'Invalid Signature');

    const { public_id: publicId = '', type = 'upload', folder } = params;
    if (/[?&#\\%<>+]/.test(publicId)) return fail(400, `public_id (${publicId}) is invalid`);
    const fullId = folder ? `${folder}/${publicId}` : publicId;
    const id = `${resourceType}/${type}/${fullId}`;
    if (action === 'destroy') return void res.json({ result: assets.delete(id) ? 'ok' : 'not found' });

    if (!file || file.size === 0) return fail(400, 'Empty file');
    let content = file.buffer;
    if (range) {
      const [, start, end, total] = /^bytes (\d+)-(\d+)\/(-1|\d+)$/.exec(range) ?? [];
      const uploadId = req.get('x-unique-upload-id') as string;
      const parts = partial.get(uploadId) ?? [];
      const received = parts.reduce((sum, part) => sum + part.length, 0);
      if (Number(start) !== received || Number(end) !== received + file.size - 1) return fail(400, 'Invalid range');
      partial.set(uploadId, [...parts, file.buffer]);
      if (total === '-1')
        return file.size < 5 * MB ? fail(400, 'All parts except last must be at least 5mb') : void res.json({ done: false });
      content = Buffer.concat(partial.get(uploadId) as Buffer[]);
      partial.delete(uploadId);
      if (Number(total) !== content.length) return fail(400, 'Invalid total');
    } else if (file.size > 100 * MB) return fail(413, 'File size too large');

    const existing = params.overwrite === '0' || params.overwrite === 'false' ? assets.has(id) : false;
    if (!existing) assets.set(id, { content, params });
    res.json({
      public_id: fullId,
      resource_type: resourceType,
      type,
      bytes: content.length,
      original_filename: file.originalname,
      secure_url: `https://res.cloudinary.test/${cloud}/${resourceType}/${type}/v1/${fullId}`,
      ...(existing && { existing: true }),
    });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    assets,
    partial,
    requests,
    control,
    server,
    stop,
  };
};
