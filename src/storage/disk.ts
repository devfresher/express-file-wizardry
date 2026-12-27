import { createWriteStream, existsSync } from 'fs';
import { mkdir, realpath, rm } from 'fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'path';
import { pipeline } from 'stream/promises';
import { assertSafeKey } from '../utils/key';
import type { StorageAdapter } from './types';

const PRIVATE_FOLDER = { recursive: true, mode: 0o700 };
const NEW_PRIVATE_FILE = { flags: 'wx', mode: 0o600 };
/** Such as "file.txt:stream" and the device "NUL". */
const WINDOWS_UNSAFE = /[<>:"|?*]|(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|\/|$)/i;

export interface DiskOptions {
  /** Folder to store files in. Created if missing. Do not use a folder your app serves or runs code from. */
  directory: string;
}

const isInside = (parent: string, child: string): boolean => {
  const path = relative(parent, child);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};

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
  const assertRealFolder = async (folder: string): Promise<void> => {
    if (!isInside(await realpath(root), await realpath(folder))) {
      throw new Error('The storage key leads out of the storage directory through a symbolic link');
    }
  };

  /** Checks the part that exists before creating the rest, so no folders are created elsewhere. */
  const createFolder = async (folder: string): Promise<void> => {
    await mkdir(root, PRIVATE_FOLDER);
    let existing = folder;
    while (!existsSync(existing)) existing = dirname(existing);
    await assertRealFolder(existing);
    await mkdir(folder, PRIVATE_FOLDER);
    await assertRealFolder(folder);
  };

  return {
    name: 'disk',

    async store({ stream, key }, { signal }) {
      const path = locate(key);
      await createFolder(dirname(path));

      let created = false;
      const output = createWriteStream(path, NEW_PRIVATE_FILE);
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
        await assertRealFolder(dirname(path));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      await rm(path, { force: true });
    },
  };
};
