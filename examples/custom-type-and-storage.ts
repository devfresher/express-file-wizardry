// A file type this package does not know (3D models), sent to a storage it does not know (your own API).
import express from 'express';
import { type StorageAdapter, createUploader, defineFileType } from 'express-file-wizardry';
import { Readable } from 'node:stream';

const MODELS_URL = process.env.MODELS_URL ?? 'http://localhost:4000/models';

const glb = defineFileType({
  name: 'glb',
  mime: 'model/gltf-binary',
  extensions: ['.glb'],
  matches: (head) => head.toString('latin1', 0, 4) === 'glTF',
});

const urlOf = (key: string) => `${MODELS_URL}/${key.split('/').map(encodeURIComponent).join('/')}`;

const modelStorage = (): StorageAdapter<{ url: string }> => ({
  name: 'models',
  async store({ stream, key, mimetype }, { signal }) {
    const url = urlOf(key);
    const response = await fetch(url, {
      method: 'PUT',
      headers: { 'content-type': mimetype },
      body: Readable.toWeb(stream) as ReadableStream,
      duplex: 'half',
      signal,
    } as RequestInit);
    if (!response.ok) throw new Error(`The models API answered ${response.status}`);
    return { key, url };
  },
  async remove(key) {
    const response = await fetch(urlOf(key), { method: 'DELETE' });
    if (!response.ok && response.status !== 404) throw new Error(`The models API answered ${response.status}`);
  },
});

const app = express();
const upload = createUploader({ storage: modelStorage() });
const model = upload.single('model', { accept: glb, maxSize: '100mb' });

app.post('/models', model, (req, res) => {
  res.status(201).json({ url: model.get(req).url });
});

app.listen(process.env.PORT ?? 3000);
