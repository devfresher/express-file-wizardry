// Keeps the documentation true: compiles the examples and every TypeScript snippet, compares the
// reference tables with the code, and checks links. Run `npm run build` first.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { UPLOAD_ERROR_STATUS } from '../dist/errors.js';
import { compileAccept } from '../dist/file-types/accept.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const documents = ['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md'].concat(
  fs.readdirSync(path.join(root, 'docs')).map((name) => `docs/${name}`),
);

// What snippets without imports may use. Snippets with imports have to be complete.
const CONTEXT = `
import express, { type RequestHandler } from 'express';
import { type StorageAdapter, createUploader, defineFileType, disk, memory } from 'express-file-wizardry';
declare const app: express.Express;
declare const requireLogin: RequestHandler;
declare const savedKey: string;
declare class AppError extends Error { constructor(message: string, status: number); }
declare const db: { files: { insert(file: object): Promise<void>; delete(file: object): Promise<void> } };
const upload = createUploader({ storage: disk({ directory: 'x' }) });
const avatar = upload.single('avatar', { accept: 'image' });
const report = upload.single('report', { accept: 'document' });
void [app, requireLogin, savedKey, AppError, db, avatar, report, defineFileType, memory];
void (0 as unknown as StorageAdapter);
`;
// Modules that snippets import but this repository does not have.
const STAND_INS = `
declare module '@azure/identity' {
  import type { TokenCredential } from '@azure/core-auth';
  export const DefaultAzureCredential: new () => TokenCredential;
}
`;
const MY_STORAGE = `
import type { StorageAdapter } from 'express-file-wizardry';
export declare const databaseStorage: () => StorageAdapter<{ savedAt: Date }>;
export declare const db: { files: { find(file: object): Promise<{ content: Buffer } | undefined> } };
`;

const folder = path.join(root, '.docs-check');
fs.rmSync(folder, { recursive: true, force: true });
fs.mkdirSync(folder);
try {
  let snippets = 0;
  for (const document of documents) {
    const text = read(document);
    for (const { 1: code, index } of text.matchAll(/^```ts\n(.*?)^```$/gms)) {
      const line = text.slice(0, index).split('\n').length;
      const name = `${document.replace(/\W+/g, '-')}-line-${line}.ts`;
      const complete = /^import /m.test(code);
      const source = complete ? code : `${CONTEXT}\nexport const snippet = async () => {\n${code}\n};\n`;
      fs.writeFileSync(path.join(folder, name), source);
      snippets += 1;
    }
  }
  fs.writeFileSync(path.join(folder, 'stand-ins.d.ts'), STAND_INS);
  fs.writeFileSync(path.join(folder, 'my-storage.ts'), MY_STORAGE);
  fs.writeFileSync(
    path.join(folder, 'tsconfig.json'),
    JSON.stringify({ extends: '../tsconfig.examples.json', include: ['./*.ts', '../examples/*.ts'] }),
  );
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', '.docs-check'], { cwd: root, stdio: 'inherit' });
  console.log(`ok   ${snippets} snippets and the examples compile`);
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}

const assertRows = (document, rows) => {
  const text = read(document);
  const missing = rows.filter((row) => !text.includes(row));
  assert.deepEqual(missing, [], `${document} needs these table rows`);
};
const PRESETS = ['image', 'video', 'audio', 'document', 'spreadsheet', 'archive', 'csv', 'pdf'];
assertRows(
  'docs/file-types.md',
  PRESETS.map((preset) => {
    const extensions = compileAccept(preset).types.flatMap((type) => type.extensions);
    return `| \`${preset}\` | ${[...new Set(extensions)].map((extension) => `\`${extension}\``).join(' ')} |`;
  }),
);
assertRows(
  'README.md',
  Object.entries(UPLOAD_ERROR_STATUS).map(([code, status]) => `| \`${code}\` | ${status} |`),
);
console.log('ok   the tables match the code');

const anchorsOf = (document) =>
  [...read(document).matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-'),
  );
for (const document of documents) {
  for (const [, link] of read(document).matchAll(/\]\((?!https?:|mailto:)([^)\s]+)\)/g)) {
    const [file, anchor] = link.split('#');
    const target = file ? path.join(path.dirname(document), file) : document;
    assert.ok(fs.existsSync(path.join(root, target)), `${document}: ${link} does not exist`);
    if (anchor) assert.ok(anchorsOf(target).includes(anchor), `${document}: ${link} has no such heading`);
  }
}
console.log('ok   links work');
