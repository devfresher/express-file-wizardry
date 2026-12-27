import { Size, parseSize } from '../size';
import type { StorageAdapter } from './adapter';

export interface MemoryOptions {
  /** Largest `maxSize` a rule may ask for, because every file is held in memory. Default: 50mb. */
  maxFileSize?: Size;
}

/** Keeps each file in memory as `file.buffer`. */
export const memory = ({ maxFileSize = '50mb' }: MemoryOptions = {}): StorageAdapter<{ buffer: Buffer }> => ({
  name: 'memory',
  maxFileSize: parseSize(maxFileSize, 'memory: maxFileSize'),
  async store({ stream, key }) {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { key, buffer: Buffer.concat(chunks) };
  },
  async remove() {
    // Nothing to delete: the buffer goes when the request does.
  },
});
