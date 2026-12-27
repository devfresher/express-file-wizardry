import { GB, KB, MB } from '../constants';

const UNITS = { b: 1, kb: KB, mb: MB, gb: GB } as const;
type Unit = keyof typeof UNITS;

/** Bytes, or a string such as `'500kb'` or `'5mb'`. 1kb is 1024 bytes. */
export type Size = number | `${number}${Unit}`;

const toBytes = (value: unknown): number => {
  if (typeof value === 'number') return value;
  const [, amount, unit] = (typeof value === 'string' && /^(\d+(?:\.\d+)?) ?(b|kb|mb|gb)$/i.exec(value)) || [];
  return unit ? Number(amount) * UNITS[unit.toLowerCase() as Unit] : NaN;
};

export const parseSize = (value: Size, option: string): number => {
  const bytes = Math.floor(toBytes(value));
  if (!Number.isSafeInteger(bytes) || bytes < 1) {
    throw new TypeError(`${option} must be a positive number of bytes or a string like '5mb', received ${String(value)}`);
  }
  return bytes;
};
