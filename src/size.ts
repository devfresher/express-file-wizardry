const UNITS = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 } as const;

/** Bytes, or a string such as `'500kb'` or `'5mb'`. 1kb is 1024 bytes. */
export type Size = number | `${number}${keyof typeof UNITS}`;

/** Converts a size to whole bytes. Throws for anything that is not a positive, finite size. */
export const parseSize = (value: Size, option: string): number => {
  let bytes = NaN;
  if (typeof value === 'number') {
    bytes = value;
  } else if (typeof value === 'string') {
    const match = /^(\d+(?:\.\d+)?) ?(b|kb|mb|gb)$/i.exec(value);
    if (match) bytes = Number(match[1]) * UNITS[(match[2] as string).toLowerCase() as keyof typeof UNITS];
  }

  bytes = Math.floor(bytes);
  if (!Number.isSafeInteger(bytes) || bytes < 1) {
    throw new TypeError(`${option} must be a positive number of bytes or a string like '5mb', received ${String(value)}`);
  }
  return bytes;
};
