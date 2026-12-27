import { HEAD_BYTES } from '../constants';
import { detectAudioFrames } from './formats/audio';
import { ascii, found, likely, startsWith } from './formats/helpers';
import { detectIsoMedia, detectMatroska, detectOgg, detectRiff } from './formats/media';
import { SIGNATURES } from './formats/signatures';
import { isTar, isTarNamedMz } from './formats/tar';
import { decodeText, sniffActiveText, startsActive } from './formats/text';
import { detectZip } from './formats/zip';
import type { Detection } from './types';

const BMP_HEADER_SIZES = [12, 40, 52, 56, 64, 108, 124];

const isBmp = (head: Buffer): boolean =>
  startsWith(head, '424d') && head.length >= 18 && BMP_HEADER_SIZES.includes(head.readUInt32LE(14));
const isIco = (head: Buffer): boolean => startsWith(head, '00000100') && head.length >= 6 && head.readUInt16LE(4) > 0;
const isBzip2 = (head: Buffer): boolean => /^BZh[1-9]1AY&SY$/.test(ascii(head, 0, 10));

export const detect = (input: Buffer): Detection | undefined => {
  const head = input.subarray(0, HEAD_BYTES);
  if (head.length === 0) return undefined;

  const content = decodeText(head);
  // First, because Windows runs these whatever follows. Ordinary text can start with "MZ" too.
  if (content === undefined && startsWith(head, '4d5a') && !isTarNamedMz(head)) return found('exe');

  const signature = SIGNATURES.find(([hex]) => startsWith(head, hex));
  if (signature) return found(signature[1]);
  if (startsWith(head, 'd0cf11e0a1b11ae1')) return { possible: ['doc', 'xls', 'ppt'], certainty: 'signature' };
  if (startsWith(head, '1a45dfa3')) return detectMatroska(head);
  if (startsWith(head, '4f676753')) return detectOgg(head);

  const container = detectZip(head) ?? detectRiff(head) ?? detectIsoMedia(head);
  if (container) return container;
  if (isBzip2(head)) return found('bzip2');
  if (isTar(head) && !startsActive(head)) return found('tar');
  if (isBmp(head)) return found('bmp');
  if (isIco(head)) return found('ico');

  if (content === undefined) return detectAudioFrames(head);
  const active = sniffActiveText(content);
  return active && likely(active);
};
