import { ascii } from './helpers';

const HEADER_BYTES = 512;
const NAME_BYTES = 100;
const CHECKSUM = { start: 148, end: 156 };

/** The bytes that hold the sum count as spaces. */
const hasValidChecksum = (head: Buffer): boolean => {
  if (head.length < HEADER_BYTES) return false;
  let sum = (CHECKSUM.end - CHECKSUM.start) * 0x20;
  for (let i = 0; i < HEADER_BYTES; i += 1) {
    if (i < CHECKSUM.start || i >= CHECKSUM.end) sum += head[i] as number;
  }
  return parseInt(ascii(head, CHECKSUM.start, 8).replace(/^[ \0]+/, ''), 8) === sum;
};

export const isTar = (head: Buffer): boolean => ascii(head, 257, 5) === 'ustar' && hasValidChecksum(head);

/**
 * Whether "MZ" is only how a file name starts. Windows reads the position of the program from bytes 60
 * to 63. It refuses positions made of text, but not those of names that end there, so those are rejected.
 */
export const isTarNamedMz = (head: Buffer): boolean => {
  if (!isTar(head)) return false;
  const afterName = head.subarray(head.indexOf(0), NAME_BYTES);
  const position = head.readUInt32LE(60);
  return afterName.every((byte) => byte === 0) && (position === 0 || position >= 0x20202020);
};
