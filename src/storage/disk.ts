import { createWriteStream } from 'fs';
import { mkdir, realpath, rm } from 'fs/promises';
import { dirname, relative, isAbsolute, resolve, sep } from 'path';
import { pipeline } from 'stream/promises';
import { assertSafeKey } from '../key';
import type { StorageAdapter } from './adapter';

export interface DiskOptions {
  /** Folder to store files in. Created if missing. Do not use a folder your app serves or runs code from. */
  directory: string;
}

const isInside = (parent: string, child: string): boolean => {
  const path = relative(parent, child);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};

// Characters and device names with a special meaning on Windows, such as "file.txt:stream" and "NUL".
const WINDOWS_UNSAFE = /[<>:"|?*]|(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|\/|$)/i;

/** Saves each file under `directory`, and adds its full `path`. Never overwrites an existing file. */
export const disk = (options: DiskOptions): StorageAdapter<{ path: string }> => {
  const directory = options?.directory;
  if (typeof directory !== 'string' || directory === '') throw new TypeError('disk: directory is required');
  const root = resolve(directory);

  const locate = (key: string): string => {
    const path = resolve(root, assertSafeKey(key));
    if (path === root || !isInside(root, path) || (process.platform === 'win32' && WINDOWS_UNSAFE.test(key))) {
      throw new Error('The storage key does not lead to a file inside the storage directory');
    }
    return path;
  };

  /** Symbolic links could lead out of the directory even when the path looks right. */
  const assertRealFolder = async (path: string): Promise<void> => {
    if (!isInside(await realpath(root), await realpath(dirname(path)))) {
      throw new Error('The storage key leads out of the storage directory through a symbolic link');
    }
  };

  return {
    name: 'disk',

    async store({ stream, key }, { signal }) {
      const path = locate(key);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await assertRealFolder(path);

      let created = false;
      const output = createWriteStream(path, { flags: 'wx', mode: 0o600 });
      output.once('open', () => {
        created = true;
      });
      try {
        await pipeline(stream, output, { signal });
      } catch (error) {
        // If the file already existed, it belongs to someone else.
        if (created) await rm(path, { force: true });
        throw error;
      }
      return { key, path };
    },

    async remove(key) {
      const path = locate(key);
      try {
        await assertRealFolder(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      await rm(path, { force: true });
    },
  };
};
