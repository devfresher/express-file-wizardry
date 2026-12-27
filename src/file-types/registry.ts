import type { BuiltInType, FileType } from './types';

const type = (
  mime: string,
  extensions: string,
  extra: Pick<BuiltInType, 'aliases' | 'optIn' | 'text'> = {},
): Omit<BuiltInType, 'name'> => ({ mime, extensions: extensions.split(' '), ...extra });

const ooxml = 'application/vnd.openxmlformats-officedocument';
const odf = 'application/vnd.oasis.opendocument';
const optIn = true;
const text = true;

const DEFINITIONS = {
  // Images
  jpeg: type('image/jpeg', '.jpg .jpeg .jfif', { aliases: ['image/jpg', 'image/pjpeg'] }),
  png: type('image/png', '.png', { aliases: ['image/x-png'] }),
  gif: type('image/gif', '.gif'),
  webp: type('image/webp', '.webp'),
  avif: type('image/avif', '.avif'),
  heic: type('image/heic', '.heic', { aliases: ['image/heic-sequence'] }),
  heif: type('image/heif', '.heif', { aliases: ['image/heif-sequence'] }),
  bmp: type('image/bmp', '.bmp', { aliases: ['image/x-ms-bmp', 'image/x-bmp'] }),
  tiff: type('image/tiff', '.tif .tiff'),
  ico: type('image/x-icon', '.ico', { aliases: ['image/vnd.microsoft.icon'] }),
  svg: type('image/svg+xml', '.svg', { optIn }),

  // Video
  mp4: type('video/mp4', '.mp4 .m4v', { aliases: ['video/x-m4v'] }),
  mov: type('video/quicktime', '.mov .qt'),
  webm: type('video/webm', '.webm'),
  mkv: type('video/x-matroska', '.mkv', { aliases: ['video/matroska'] }),
  avi: type('video/x-msvideo', '.avi', { aliases: ['video/avi', 'video/msvideo', 'video/vnd.avi'] }),
  ogv: type('video/ogg', '.ogv'),
  '3gp': type('video/3gpp', '.3gp', { aliases: ['video/3gpp2'] }),
  mpeg: type('video/mpeg', '.mpg .mpeg'),

  // Audio
  mp3: type('audio/mpeg', '.mp3', { aliases: ['audio/mp3', 'audio/x-mp3', 'audio/mpeg3'] }),
  wav: type('audio/wav', '.wav', { aliases: ['audio/x-wav', 'audio/wave', 'audio/vnd.wave'] }),
  ogg: type('audio/ogg', '.ogg .oga .opus', { aliases: ['application/ogg', 'audio/opus'] }),
  m4a: type('audio/mp4', '.m4a', { aliases: ['audio/x-m4a', 'audio/m4a'] }),
  weba: type('audio/webm', '.weba .webm'),
  aac: type('audio/aac', '.aac', { aliases: ['audio/aacp', 'audio/x-aac'] }),
  flac: type('audio/flac', '.flac', { aliases: ['audio/x-flac'] }),
  aiff: type('audio/aiff', '.aiff .aif', { aliases: ['audio/x-aiff'] }),

  // Documents and spreadsheets
  pdf: type('application/pdf', '.pdf', { aliases: ['application/x-pdf'] }),
  rtf: type('application/rtf', '.rtf', { aliases: ['text/rtf'] }),
  docx: type(`${ooxml}.wordprocessingml.document`, '.docx'),
  xlsx: type(`${ooxml}.spreadsheetml.sheet`, '.xlsx'),
  pptx: type(`${ooxml}.presentationml.presentation`, '.pptx'),
  odt: type(`${odf}.text`, '.odt'),
  ods: type(`${odf}.spreadsheet`, '.ods'),
  odp: type(`${odf}.presentation`, '.odp'),
  epub: type('application/epub+zip', '.epub'),
  // Can contain macros, and nothing in the first bytes says whether they do.
  doc: type('application/msword', '.doc', { optIn }),
  xls: type('application/vnd.ms-excel', '.xls', { optIn }),
  ppt: type('application/vnd.ms-powerpoint', '.ppt', { optIn }),
  docm: type('application/vnd.ms-word.document.macroenabled.12', '.docm', { optIn }),
  xlsm: type('application/vnd.ms-excel.sheet.macroenabled.12', '.xlsm', { optIn }),
  pptm: type('application/vnd.ms-powerpoint.presentation.macroenabled.12', '.pptm', { optIn }),

  // Archives
  zip: type('application/zip', '.zip', { aliases: ['application/x-zip-compressed', 'application/x-zip'] }),
  gzip: type('application/gzip', '.gz .tgz', { aliases: ['application/x-gzip'] }),
  tar: type('application/x-tar', '.tar'),
  '7z': type('application/x-7z-compressed', '.7z'),
  rar: type('application/vnd.rar', '.rar', { aliases: ['application/x-rar-compressed', 'application/x-rar'] }),
  bzip2: type('application/x-bzip2', '.bz2', { aliases: ['application/x-bzip'] }),
  xz: type('application/x-xz', '.xz'),

  // Text
  csv: type('text/csv', '.csv', {
    text,
    aliases: ['application/csv', 'text/x-csv', 'application/x-csv', 'text/comma-separated-values'],
  }),
  txt: type('text/plain', '.txt', { text }),
  markdown: type('text/markdown', '.md .markdown', { text, aliases: ['text/x-markdown'] }),
  json: type('application/json', '.json', { text, aliases: ['text/json'] }),
  xml: type('application/xml', '.xml', { optIn, aliases: ['text/xml'] }),
  html: type('text/html', '.html .htm', { optIn, aliases: ['application/xhtml+xml'] }),
  javascript: type('text/javascript', '.js .mjs .cjs', {
    text,
    optIn,
    aliases: ['application/javascript', 'application/x-javascript'],
  }),
  css: type('text/css', '.css', { text, optIn }),

  // Programs, listed so they are recognised and rejected
  exe: type('application/vnd.microsoft.portable-executable', '.exe .dll', {
    optIn,
    aliases: ['application/x-msdownload', 'application/x-dosexec'],
  }),
  elf: type('application/x-elf', '.elf .so', { optIn, aliases: ['application/x-executable'] }),
  macho: type('application/x-mach-binary', '.dylib', { optIn }),
  script: type('application/x-sh', '.sh', { optIn, aliases: ['text/x-shellscript'] }),
  jar: type('application/java-archive', '.jar', { optIn }),
  apk: type('application/vnd.android.package-archive', '.apk', { optIn }),
};

export type TypeName = keyof typeof DEFINITIONS;

export const TYPES = Object.fromEntries(
  Object.entries(DEFINITIONS).map(([name, definition]) => [name, { name, ...definition }]),
) as Record<TypeName, BuiltInType>;

export const ALL_TYPES: readonly BuiltInType[] = Object.values(TYPES);

export const hasMime = (type: FileType, mime: string): boolean =>
  type.mime === mime || type.aliases?.includes(mime) === true;
