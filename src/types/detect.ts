import { OfficeList, readContentTypes } from './office';
import type { TypeName } from './registry';
import { decodeText, sniffActiveText, startsActive } from './text';

/** How much of each file is examined. Only the list of contents in Office files is ever decompressed. */
export const HEAD_BYTES = 4100;

export interface Detection {
  /** What the bytes prove. Missing when several types share the format and none is the general case. */
  readonly type?: TypeName;
  /** More specific types that use the same format, which the bytes seen so far cannot tell apart. */
  readonly possible: readonly TypeName[];
  /** `container` means a more dangerous type using the same format could not be ruled out. */
  readonly certainty: 'signature' | 'container' | 'heuristic';
}

const found = (type: TypeName, possible: readonly TypeName[] = []): Detection => ({
  type,
  possible,
  certainty: 'signature',
});
const likely = (type: TypeName): Detection => ({ type, possible: [], certainty: 'heuristic' });

const ascii = (head: Buffer, start: number, length: number): string => head.toString('latin1', start, start + length);
const startsWith = (head: Buffer, hex: string): boolean =>
  head.length >= hex.length / 2 && head.toString('hex', 0, hex.length / 2) === hex;

const PREFIXES: readonly (readonly [hex: string, type: TypeName])[] = [
  ['ffd8ff', 'jpeg'],
  ['89504e470d0a1a0a', 'png'],
  ['474946383761', 'gif'],
  ['474946383961', 'gif'],
  ['49492a00', 'tiff'],
  ['4d4d002a', 'tiff'],
  ['255044462d', 'pdf'],
  ['7b5c727466', 'rtf'],
  ['664c6143', 'flac'],
  ['49443302', 'mp3'],
  ['49443303', 'mp3'],
  ['49443304', 'mp3'],
  ['000001ba', 'mpeg'],
  ['000001b3', 'mpeg'],
  ['1f8b08', 'gzip'],
  ['377abcaf271c', '7z'],
  ['526172211a07', 'rar'],
  ['fd377a585a00', 'xz'],
  ['7f454c46', 'elf'],
  ['feedface', 'macho'],
  ['feedfacf', 'macho'],
  ['cefaedfe', 'macho'],
  ['cffaedfe', 'macho'],
  ['cafebabe', 'macho'],
];

/** MP4, QuickTime, HEIC, AVIF and 3GP share one container, told apart by its "brand". */
const detectIsoMedia = (head: Buffer): Detection | undefined => {
  const box = ascii(head, 4, 4);
  if (box === 'moov' || box === 'mdat' || box === 'wide') {
    return decodeText(head) === undefined && !startsActive(head) ? found('mov') : undefined;
  }
  if (box !== 'ftyp' || head.length < 12 || head[0] !== 0) return undefined;

  const end = Math.min(head.readUInt32BE(0), head.length);
  const brands = [ascii(head, 8, 4)];
  for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(head, offset, 4));
  const [major = ''] = brands;

  if (major === 'qt  ') return found('mov');
  if (major.startsWith('M4A') || major.startsWith('M4B')) return found('m4a');
  if (major.startsWith('3g')) return found('3gp');
  if (major === 'avif' || major === 'avis') return found('avif');
  if (/^he[iv][cmsx]$/.test(major)) return found('heic');
  if (major === 'mif1' || major === 'msf1') {
    if (brands.includes('avif') || brands.includes('avis')) return found('avif');
    return found(brands.some((brand) => /^he[iv][cmsx]$/.test(brand)) ? 'heic' : 'heif');
  }
  // Browsers record audio-only MP4 with the same brands as video.
  if (brands.some((brand) => /^(?:iso[m2-9]|mp4[12]|avc1|dash|M4V[ HP]|MSNV|mmp4|f4v )$/.test(brand))) {
    return found('mp4', ['m4a']);
  }
  return undefined;
};

const PACKAGES: readonly (readonly [mime: string, type: TypeName])[] = [
  ['application/vnd.oasis.opendocument.text', 'odt'],
  ['application/vnd.oasis.opendocument.spreadsheet', 'ods'],
  ['application/vnd.oasis.opendocument.presentation', 'odp'],
  ['application/epub+zip', 'epub'],
];

const WITH_MACROS: readonly TypeName[] = ['docm', 'xlsm', 'pptm'];
const FOLDERS = { 'word/': 'docx', 'xl/': 'xlsx', 'ppt/': 'pptx' } as const;
const OFFICE_FILE = /\.(?:(?:do[ct]|xl[sta]|pp[tsa]|pot)[xm]|od[tsp]|epub|zip)$/i;
const OFFICE_PART = /^(?:\[Content_Types\]|_rels\/|word\/|xl\/|ppt\/|docProps\/|customXml\/|mimetype$)/i;
const CONTENT_TYPES = /^\[Content_Types\]\.xml$/i;

const detectZip = (head: Buffer): Detection | undefined => {
  // An empty archive or a split marker can come before the first entry.
  if (!['504b0304', '504b0506', '504b0708'].some((hex) => startsWith(head, hex))) return undefined;
  const first = head.indexOf('PK\u0003\u0004', 0, 'latin1');
  if (first === -1) return found('zip');

  const names: string[] = [];
  const lists: OfficeList[] = [];
  let listCount = 0;
  for (let at = first; at !== -1 && at + 30 <= head.length; at = head.indexOf('PK\u0003\u0004', at + 4, 'latin1')) {
    const name = ascii(head, at + 30, head.readUInt16LE(at + 26));
    if (CONTENT_TYPES.test(name)) {
      listCount += 1;
      // Two at most: a small file could otherwise make us read the same data many times.
      const wanted = listCount === 1 || (listCount === 2 && names.some((earlier) => OFFICE_FILE.test(earlier)));
      if (wanted) lists.push(readContentTypes(head, at));
    }
    names.push(name);
  }

  // Before all else, because Java and Android run these whatever else is in the file.
  if (names.includes('AndroidManifest.xml')) return found('apk');
  if (names.some((name) => /^META-INF\/MANIFEST\.MF/i.test(name)) || names[0] === 'META-INF/') return found('jar');

  // An archive of uncompressed Office files, so the entries that follow are from the file inside.
  const fileInside = names.findIndex((name) => OFFICE_FILE.test(name));
  const ownPart = names.findIndex((name) => OFFICE_PART.test(name));
  if (fileInside !== -1 && (ownPart === -1 || fileInside < ownPart)) return found('zip', [...WITH_MACROS, 'jar', 'apk']);

  const macros = names.some((name) => /vbaProject\.bin$/i.test(name));
  const suspicious: Detection = { possible: WITH_MACROS, certainty: 'signature' };
  const [list, inner] = lists;
  // No Office program writes two lists, and each reader would choose its own. The exception is a second
  // list that belongs to an uncompressed Office file inside this one.
  if (listCount > lists.length) return suspicious;
  if (list?.suspicious || inner?.suspicious || inner?.type?.endsWith('m')) return suspicious;

  if (names[0] === 'mimetype' && head.readUInt16LE(first + 8) === 0) {
    // The next entry's "PK" follows the MIME type with nothing in between.
    const mime = /^application\/[a-z.+-]+/.exec(ascii(head, first + 38 + head.readUInt16LE(first + 28), 80))?.[0];
    const type = PACKAGES.find(([name]) => name === mime)?.[1];
    if (type && (list || macros)) return suspicious;
    // OpenDocument uses the same type with and without macros, so they can never be ruled out.
    if (type) return { type, possible: [], certainty: type === 'epub' ? 'signature' : 'container' };
  }

  const folder = (['word/', 'xl/', 'ppt/'] as const).find((start) => names.some((name) => name.startsWith(start)));
  const isOffice = list !== undefined || names.includes('_rels/.rels');
  const office = list?.type ?? (folder && isOffice ? FOLDERS[folder] : undefined);
  if (office) {
    const macroType = `${office.slice(0, 3)}m` as TypeName;
    if (macros || office === macroType) return found(macroType);
    const certain = list?.complete && !inner;
    return { type: office, possible: [macroType], certainty: certain ? 'signature' : 'container' };
  }
  if (macros) return found('zip', WITH_MACROS);
  return found('zip', ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', ...WITH_MACROS, 'jar', 'apk']);
};

const OGG_AUDIO = ['OpusHead', '\u0001vorbis', 'Speex   ', '\u007fFLAC'];

const detectOgg = (head: Buffer): Detection | undefined => {
  const codec = ascii(head, 28, 8);
  if (OGG_AUDIO.some((name) => codec.startsWith(name))) return found('ogg');
  if (codec.startsWith('\u0080theora') || codec.startsWith('fishead')) return found('ogv');
  return undefined;
};

const detectMatroska = (head: Buffer): Detection | undefined => {
  // The DocType element: ID 0x4282, a one-byte length, then the name.
  const at = head.indexOf('4282', 4, 'hex');
  if (at === -1) return undefined;
  const docType = ascii(head, at + 3, 8);
  if (docType.startsWith('webm')) return found('webm', ['weba']);
  return docType === 'matroska' ? found('mkv') : undefined;
};

const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES = [44100, 48000, 32000];

/** Length of the MPEG layer 3 frame starting at `at`, or 0 if there is no valid header there. */
const mp3FrameLength = (head: Buffer, at: number): number => {
  if (at + 4 > head.length || head[at] !== 0xff) return 0;
  const second = head[at + 1] as number;
  const third = head[at + 2] as number;
  const version = (second >> 3) & 3; // 0: MPEG 2.5, 2: MPEG 2, 3: MPEG 1
  const sampleRate = SAMPLE_RATES[(third >> 2) & 3];
  const bitrate = (version === 3 ? BITRATES_V1 : BITRATES_V2)[third >> 4];
  if ((second & 0xe6) !== 0xe2 || version === 1 || !sampleRate || !bitrate) return 0;

  const divisor = version === 3 ? 1 : version === 2 ? 2 : 4;
  const samples = version === 3 ? 144 : 72;
  return Math.floor((samples * bitrate * 1000) / (sampleRate / divisor)) + ((third >> 1) & 1);
};

/** Raw MP3 and AAC have no signature, only repeating frame headers. */
const detectAudioFrames = (head: Buffer): Detection | undefined => {
  const mp3 = mp3FrameLength(head, 0);
  if (mp3 > 0 && (mp3 + 4 > head.length || mp3FrameLength(head, mp3) > 0)) return likely('mp3');

  const isAdts = (at: number) => head[at] === 0xff && ((head[at + 1] as number) & 0xf6) === 0xf0;
  if (head.length >= 7 && isAdts(0)) {
    const length = (((head[3] as number) & 3) << 11) | ((head[4] as number) << 3) | ((head[5] as number) >> 5);
    if (length >= 7 && (length + 2 > head.length || isAdts(length))) return likely('aac');
  }
  return undefined;
};

/** The sum of the first 512 bytes, with the eight bytes that hold the sum itself counted as spaces. */
const hasTarChecksum = (head: Buffer): boolean => {
  if (head.length < 512) return false;
  let sum = 8 * 0x20;
  for (let i = 0; i < 512; i += 1) if (i < 148 || i >= 156) sum += head[i] as number;
  return parseInt(ascii(head, 148, 8).replace(/^[ \0]+/, ''), 8) === sum;
};

const isTar = (head: Buffer): boolean => ascii(head, 257, 5) === 'ustar' && hasTarChecksum(head);

/**
 * Whether "MZ" is only how the first file name in a TAR starts. Windows reads the position of the program
 * from bytes 60 to 63, which in a name are either empty or text, and text gives a position it refuses.
 * A name that ends inside those bytes gives a usable position, so that TAR is rejected like a program.
 */
const isTarNamedMz = (head: Buffer): boolean => {
  if (!isTar(head)) return false;
  const end = head.indexOf(0);
  const position = head.readUInt32LE(60);
  return head.subarray(end, 100).every((byte) => byte === 0) && (position === 0 || position >= 0x20202020);
};

const BMP_HEADER_SIZES = [12, 40, 52, 56, 64, 108, 124];

/** Identifies a file from its first bytes, ignoring its name and declared type. */
export const detect = (input: Buffer): Detection | undefined => {
  const head = input.length > HEAD_BYTES ? input.subarray(0, HEAD_BYTES) : input;
  if (head.length === 0) return undefined;

  const content = decodeText(head);
  // First, because Windows runs these whatever follows. Two bytes are weak evidence, so ordinary text
  // starting with "MZ" is not treated as a program.
  if (content === undefined && startsWith(head, '4d5a') && !isTarNamedMz(head)) return found('exe');

  const prefix = PREFIXES.find(([hex]) => startsWith(head, hex));
  if (prefix) return found(prefix[1]);

  if (startsWith(head, 'd0cf11e0a1b11ae1')) {
    return { possible: ['doc', 'xls', 'ppt'], certainty: 'signature' };
  }
  if (startsWith(head, '1a45dfa3')) return detectMatroska(head);
  if (startsWith(head, '4f676753')) return detectOgg(head);
  if (startsWith(head, '504b')) {
    const zip = detectZip(head);
    if (zip) return zip;
  }

  const form = ascii(head, 0, 4);
  const kind = ascii(head, 8, 4);
  if (form === 'RIFF' && kind === 'WEBP') return found('webp');
  if (form === 'RIFF' && kind === 'WAVE') return found('wav');
  if (form === 'RIFF' && kind === 'AVI ') return found('avi');
  if (form === 'FORM' && (kind === 'AIFF' || kind === 'AIFC')) return found('aiff');

  const media = detectIsoMedia(head);
  if (media) return media;

  if (/^BZh[1-9]/.test(form) && ascii(head, 4, 6) === '1AY&SY') return found('bzip2');
  if (isTar(head) && !startsActive(head)) return found('tar');
  if (form.startsWith('BM') && head.length >= 18 && BMP_HEADER_SIZES.includes(head.readUInt32LE(14))) return found('bmp');
  if (startsWith(head, '00000100') && head.length >= 6 && head.readUInt16LE(4) > 0) return found('ico');

  if (content === undefined) return detectAudioFrames(head);
  const active = sniffActiveText(content);
  return active && likely(active);
};
