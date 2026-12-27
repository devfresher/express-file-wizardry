import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext } from 'node:test';
import { UploadError } from '../dist/index.js';

export interface Harness {
  url: string;
  port: number;
  app: Express;
  /** Every error that reached Express, in order. */
  errors: unknown[];
  /** How often the route handler ran. */
  handled: number;
}

/** Starts an app with one upload route at `/`, which responds with whatever `respond` returns. */
export const serve = async (
  t: TestContext,
  middleware: RequestHandler | RequestHandler[],
  respond: (req: express.Request) => unknown = () => 'ok',
): Promise<Harness> => {
  const app = express();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const harness: Harness = { url: `http://127.0.0.1:${port}/`, port, app, errors: [], handled: 0 };

  app.post('/', middleware, (req: express.Request, res: express.Response) => {
    harness.handled += 1;
    res.json(respond(req) ?? null);
  });
  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    harness.errors.push(error);
    res.status(error.status ?? 500).json({ code: error.errorCode, field: error.field, message: error.message });
  };
  app.use(onError);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return harness;
};

type Part = [field: string, content: Buffer | string, filename?: string, type?: string];

export const form = (...parts: Part[]): FormData => {
  const data = new FormData();
  for (const [field, content, filename, type = 'application/octet-stream'] of parts) {
    if (filename === undefined) data.append(field, String(content));
    else data.append(field, new Blob([new Uint8Array(Buffer.from(content))], { type }), filename);
  }
  return data;
};

export const post = async (url: string, body: FormData | string | Buffer, headers: Record<string, string> = {}) => {
  const response = await fetch(url, { method: 'POST', body: body as BodyInit, headers });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, body: (await response.json()) as any };
};

export const BOUNDARY = 'boundary';
export const MULTIPART = `multipart/form-data; boundary=${BOUNDARY}`;
/** A multipart body written by hand, for requests no real client would send. */
export const raw = (...parts: [headers: string, content: string | Buffer][]): Buffer =>
  Buffer.concat([
    ...parts.flatMap(([headers, content]) => [
      Buffer.from(`--${BOUNDARY}\r\n${headers}\r\n\r\n`),
      Buffer.from(content),
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${BOUNDARY}--\r\n`),
  ]);
export const fileHeader = (field: string, filename: string, type = 'image/png'): string =>
  `Content-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}`;

export const until = async (check: () => boolean, ms = 5000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for a condition');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

export const onlyError = (harness: Harness): UploadError => {
  if (harness.errors.length !== 1 || harness.handled !== 0) {
    throw new Error(`expected one error and no handler, got ${harness.errors.length} and ${harness.handled}`);
  }
  return harness.errors[0] as UploadError;
};
