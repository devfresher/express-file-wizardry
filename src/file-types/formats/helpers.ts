import type { TypeName } from '../registry';
import type { Detection } from '../types';

export const found = (type: TypeName, possible: readonly TypeName[] = []): Detection => ({
  type,
  possible,
  certainty: 'signature',
});
export const likely = (type: TypeName): Detection => ({ type, possible: [], certainty: 'heuristic' });

export const ascii = (head: Buffer, start: number, length: number): string => head.toString('latin1', start, start + length);
export const startsWith = (head: Buffer, hex: string): boolean =>
  head.length >= hex.length / 2 && head.toString('hex', 0, hex.length / 2) === hex;
