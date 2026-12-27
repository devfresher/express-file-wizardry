import type { TypeName } from '../registry';
import type { Detection } from '../types';
import { ascii, found } from './helpers';
import { decodeText, startsActive } from './text';

const RIFF_TYPES: ReadonlyMap<string, TypeName> = new Map([
  ['RIFFWEBP', 'webp'],
  ['RIFFWAVE', 'wav'],
  ['RIFFAVI ', 'avi'],
  ['FORMAIFF', 'aiff'],
  ['FORMAIFC', 'aiff'],
]);
const OGG_AUDIO = ['OpusHead', '\u0001vorbis', 'Speex   ', '\u007fFLAC'];
const OGG_VIDEO = ['\u0080theora', 'fishead'];
const HEIC_BRAND = /^he[iv][cmsx]$/;
const AVIF_BRAND = /^avi[fs]$/;
const MP4_BRAND = /^(?:iso[m2-9]|mp4[12]|avc1|dash|M4V[ HP]|MSNV|mmp4|f4v )$/;

export const detectRiff = (head: Buffer): Detection | undefined => {
  const type = RIFF_TYPES.get(ascii(head, 0, 4) + ascii(head, 8, 4));
  return type && found(type);
};

/** MP4, QuickTime, HEIC, AVIF and 3GP share one container, told apart by its "brand". */
export const detectIsoMedia = (head: Buffer): Detection | undefined => {
  const box = ascii(head, 4, 4);
  if (box === 'moov' || box === 'mdat' || box === 'wide') {
    return decodeText(head) === undefined && !startsActive(head) ? found('mov') : undefined;
  }
  if (box !== 'ftyp' || head.length < 12 || head[0] !== 0) return undefined;

  const major = ascii(head, 8, 4);
  const brands = [major];
  const end = Math.min(head.readUInt32BE(0), head.length);
  for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(head, offset, 4));
  const hasBrand = (pattern: RegExp): boolean => brands.some((brand) => pattern.test(brand));

  if (major === 'qt  ') return found('mov');
  if (/^M4[AB]/.test(major)) return found('m4a');
  if (major.startsWith('3g')) return found('3gp');
  if (AVIF_BRAND.test(major)) return found('avif');
  if (HEIC_BRAND.test(major)) return found('heic');
  if (major === 'mif1' || major === 'msf1') {
    if (hasBrand(AVIF_BRAND)) return found('avif');
    return found(hasBrand(HEIC_BRAND) ? 'heic' : 'heif');
  }
  // Browsers record audio-only MP4 with the same brands as video.
  return hasBrand(MP4_BRAND) ? found('mp4', ['m4a']) : undefined;
};

export const detectOgg = (head: Buffer): Detection | undefined => {
  const codec = ascii(head, 28, 8);
  if (OGG_AUDIO.some((name) => codec.startsWith(name))) return found('ogg');
  return OGG_VIDEO.some((name) => codec.startsWith(name)) ? found('ogv') : undefined;
};

export const detectMatroska = (head: Buffer): Detection | undefined => {
  // The DocType element: ID 0x4282, a one-byte length, then the name.
  const at = head.indexOf('4282', 4, 'hex');
  if (at === -1) return undefined;
  const docType = ascii(head, at + 3, 8);
  if (docType.startsWith('webm')) return found('webm', ['weba']);
  return docType === 'matroska' ? found('mkv') : undefined;
};
