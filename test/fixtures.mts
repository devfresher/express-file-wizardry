/** Small files built in code, so every byte that matters is visible. */
const bytes = (...parts: (string | number[] | Buffer)[]): Buffer =>
  Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));

const u16 = (value: number) => [value & 0xff, value >> 8];
const zeros = (length: number) => Buffer.alloc(length);

/** A ZIP local file header and its content: stored as it is if text, or already compressed if a buffer. */
const entry = (name: string, content: string | Buffer = '') =>
  bytes(
    'PK\x03\x04',
    [20, 0, 0, 0],
    [typeof content === 'string' ? 0 : 8, 0],
    zeros(8),
    u16(content.length),
    [0, 0],
    u16(content.length),
    [0, 0],
    u16(name.length),
    [0, 0],
    name,
    content,
  );
export const zip = (...entries: [name: string, content?: string | Buffer][]) =>
  bytes(...entries.map(([name, content]) => entry(name, content)), 'PK\x01\x02', zeros(42), 'PK\x05\x06', zeros(18));

const ooxml = (main: string, ...names: string[]) =>
  zip(
    [
      '[Content_Types].xml',
      `<Types><Override PartName="/${names[0]}" ContentType="application/vnd.${main}.main+xml"/></Types>`,
    ],
    ['_rels/.rels', '<R/>'],
    ...names.map((name): [string, string] => [name, 'data']),
  );
const odf = (mime: string) => zip(['mimetype', mime], ['content.xml', '<x/>']);

export const ftyp = (major: string, ...compatible: string[]) =>
  bytes([0, 0, 0, 16 + compatible.length * 4], 'ftyp', major, [0, 0, 0, 0], ...compatible, [0, 0, 0, 8], 'mdat', zeros(32));
const ebml = (docType: string) =>
  bytes(
    [0x1a, 0x45, 0xdf, 0xa3, 0x80 + 7 + docType.length + 4, 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x80 + docType.length],
    docType,
    [0x42, 0x87, 0x81, 4],
    zeros(32),
  );
const ogg = (codec: string) => bytes('OggS', [0, 2], zeros(20), [1, 30], codec, zeros(40));
const riff = (kind: string) => bytes('RIFF', [100, 0, 0, 0], kind, 'fmt ', [16, 0, 0, 0], zeros(80));
const frames = (header: number[], length: number) => {
  const frame = bytes(header, zeros(length - header.length));
  return bytes(frame, frame, frame);
};
const tar = () => {
  const block = zeros(512);
  block.write('file.txt', 0);
  block.write('0000644\0', 100);
  block.write('ustar\x0000', 257, 'latin1');
  block.write('        ', 148);
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return bytes(block, zeros(1024));
};
const bmp = bytes('BM', [70, 0, 0, 0], zeros(4), [54, 0, 0, 0, 40, 0, 0, 0], zeros(48));
const elf = bytes([0x7f], 'ELF', [2, 1, 1], zeros(60));

export const cfb = bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], zeros(600));
export const exe = bytes('MZ', [0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff], zeros(100));

/** One valid file per type that has a signature, keyed by type name. */
export const SIGNED: Record<string, Buffer> = {
  jpeg: bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], 'JFIF\0', zeros(40)),
  png: bytes([0x89], 'PNG\r\n\x1a\n', [0, 0, 0, 13], 'IHDR', zeros(17), [0, 0, 0, 0], 'IDAT', zeros(16)),
  gif: bytes('GIF89a', zeros(40)),
  webp: bytes('RIFF', [100, 0, 0, 0], 'WEBPVP8 ', zeros(80)),
  avif: ftyp('avif', 'mif1', 'miaf'),
  heic: ftyp('heic', 'mif1'),
  heif: ftyp('mif1', 'miaf'),
  bmp,
  tiff: bytes('II*\0', [8, 0, 0, 0], zeros(60)),
  mp4: ftyp('isom', 'iso2', 'avc1', 'mp41'),
  mov: ftyp('qt  '),
  webm: ebml('webm'),
  mkv: ebml('matroska'),
  avi: riff('AVI '),
  ogv: ogg('\x80theora'),
  '3gp': ftyp('3gp4'),
  mpeg: bytes([0, 0, 1, 0xba, 0x44], zeros(60)),
  mp3: bytes('ID3', [3, 0, 0, 0, 0, 0, 10], zeros(10), frames([0xff, 0xfb, 0x90, 0], 417)),
  wav: riff('WAVE'),
  ogg: ogg('OpusHead'),
  m4a: ftyp('M4A ', 'isom'),
  flac: bytes('fLaC', [0, 0, 0, 34], zeros(60)),
  aiff: bytes('FORM', [0, 0, 0, 80], 'AIFF', zeros(80)),
  pdf: bytes('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n'),
  rtf: bytes('{\\rtf1\\ansi hello}'),
  docx: ooxml('openxmlformats-officedocument.wordprocessingml.document', 'word/document.xml'),
  xlsx: ooxml('openxmlformats-officedocument.spreadsheetml.sheet', 'xl/workbook.xml'),
  pptx: ooxml('openxmlformats-officedocument.presentationml.presentation', 'ppt/presentation.xml'),
  odt: odf('application/vnd.oasis.opendocument.text'),
  ods: odf('application/vnd.oasis.opendocument.spreadsheet'),
  odp: odf('application/vnd.oasis.opendocument.presentation'),
  epub: odf('application/epub+zip'),
  zip: zip(['photo.jpg', 'data']),
  gzip: bytes([0x1f, 0x8b, 8, 0], zeros(40)),
  tar: tar(),
  '7z': bytes([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4], zeros(40)),
  rar: bytes('Rar!', [0x1a, 7, 1, 0], zeros(40)),
  bzip2: bytes('BZh91AY&SY', zeros(40)),
  xz: bytes([0xfd], '7zXZ\0', zeros(40)),
};

/** Consistent with their type, but with no signature. */
export const UNSIGNED: Record<string, Buffer> = {
  csv: Buffer.from('name,city\nAda,Lagos\n'),
  txt: Buffer.from('Hello, world.\n'),
  mp3: frames([0xff, 0xfb, 0x90, 0], 417),
  aac: frames([0xff, 0xf1, 0x50, 0x80, 0x0c, 0x9f, 0xfc], 100),
};

export const RISKY: Record<string, Buffer> = {
  svg: Buffer.from(
    '<?xml version="1.0"?>\n<!-- hi --><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  ),
  html: Buffer.from('\n <!DOCTYPE html><script>alert(1)</script>'),
  script: Buffer.from('#!/bin/sh\nrm file\n'),
  docm: ooxml('ms-word.document.macroEnabled', 'word/document.xml', 'word/vbaProject.bin'),
  xlsm: ooxml('ms-excel.sheet.macroEnabled', 'xl/workbook.xml', 'xl/vbaProject.bin'),
  jar: zip(['META-INF/MANIFEST.MF', 'x'], ['A.class', 'x']),
  apk: zip(['AndroidManifest.xml', 'x']),
  exe,
  elf,
};
