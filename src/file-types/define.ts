import { assertOptionalFunction } from '../utils/options';
import type { FileType } from './types';

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const EXTENSION = /^\.[a-z0-9][a-z0-9_+-]*(?:\.[a-z0-9_+-]+)*$/;

export const isMime = (value: string): boolean => MIME.test(value);
export const isExtension = (value: string): boolean => EXTENSION.test(value);

const toLowerCase = (value: unknown): string => String(value).toLowerCase();

/** Describes a kind of file this package does not know, for use in `accept`. */
export const defineFileType = (definition: FileType): FileType => {
  const { name, mime, extensions, aliases = [], matches } = definition;
  if (typeof name !== 'string' || name === '') throw new TypeError('A file type needs a name');

  const mimes = [mime, ...aliases].map(toLowerCase);
  const invalidMime = mimes.find((value) => !isMime(value));
  if (invalidMime !== undefined) throw new TypeError(`File type ${name}: '${invalidMime}' is not a MIME type`);

  if (!Array.isArray(extensions) || extensions.length === 0) {
    throw new TypeError(`File type ${name}: at least one extension is required`);
  }
  const normalized = extensions.map(toLowerCase);
  const invalidExtension = normalized.find((value) => !isExtension(value));
  if (invalidExtension !== undefined) {
    throw new TypeError(`File type ${name}: '${invalidExtension}' is not an extension. Use a form like '.glb'`);
  }
  assertOptionalFunction(matches, `File type ${name}: matches`);

  return Object.freeze({
    name,
    mime: mimes[0] as string,
    extensions: normalized,
    aliases: mimes.slice(1),
    ...(matches && { matches }),
  });
};
