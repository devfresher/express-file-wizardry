import http from 'http';
import { AddressInfo } from 'net';
import express, { RequestHandler } from 'express';

export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

export interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface TestServer {
  url: string;
  port: number;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

const listen = (handler: http.RequestListener, requests: RecordedRequest[] = []): Promise<TestServer> =>
  new Promise((resolve) => {
    const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        port,
        requests,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });

/** A local server that records what an SDK sends to it. */
export const recordingServer = (
  respond: (request: RecordedRequest, res: http.ServerResponse) => void,
): Promise<TestServer> => {
  const requests: RecordedRequest[] = [];
  return listen((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const recorded = {
        method: req.method as string,
        url: req.url as string,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('latin1'),
      };
      requests.push(recorded);
      respond(recorded, res);
    });
  }, requests);
};

export interface UploadResult {
  error: string | null;
  code?: string;
  file?: Record<string, unknown>;
  files?: Record<string, unknown>[];
  body: Record<string, string>;
}

/** An app that reports what the upload middleware left on the request. */
export const uploadApp = (middleware: RequestHandler): Promise<TestServer> => {
  const app = express();
  app.post('/upload', middleware, (req, res) => {
    const { fileValidationError: error } = req as unknown as { fileValidationError?: Error & { code?: string } };
    res.json({ error: error ? error.message : null, code: error?.code, file: req.file, files: req.files, body: req.body });
  });
  return listen(app);
};

export type Part = { field: string; value: string } | { field: string; content: Buffer; name: string; type: string };

export const send = async (server: TestServer, parts: Part[]): Promise<UploadResult> => {
  const form = new FormData();
  for (const part of parts) {
    if ('value' in part) form.append(part.field, part.value);
    else form.append(part.field, new Blob([new Uint8Array(part.content)], { type: part.type }), part.name);
  }
  const response = await fetch(`${server.url}/upload`, { method: 'POST', body: form, signal: AbortSignal.timeout(4000) });
  return (await response.json()) as UploadResult;
};

export const png = (name = 'a.png', content = PNG, field = 'file'): Part => ({ field, content, name, type: 'image/png' });
