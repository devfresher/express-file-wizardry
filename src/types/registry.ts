/** A kind of file. Create your own with `defineFileType`. */
export interface FileType {
  readonly name: string;
  readonly mime: string;
  /** Lowercase, with the dot. The first one is used for stored files. */
  readonly extensions: readonly string[];
  /** Other MIME types browsers send for this kind of file. */
  readonly aliases?: readonly string[];
  /**
   * Checks the first bytes of the file (up to 4,100). Without it, only the client's label is
   * compared and the file is reported as `verification: 'none'`.
   */
  readonly matches?: (head: Buffer) => boolean;
}

export interface BuiltInType extends FileType {
  /** Never part of a preset or wildcard, because the type exists to carry scripts, macros or programs, or often does. */
  readonly optIn?: boolean;
  /** Plain text with no signature, so the client's label decides between text types. */
  readonly text?: boolean;
}

const type = (
  name: string,
  mime: string,
  extensions: string,
  extra: Pick<BuiltInType, 'aliases' | 'optIn' | 'text'> = {},
): BuiltInType => ({ name, mime, extensions: extensions.split(' '), ...extra });

const ooxml = 'application/vnd.openxmlformats-officedocument';
const odf = 'application/vnd.oasis.opendocument';
const optIn = true;
const text = true;

export const TYPES = {
  // Images
  jpeg: type('jpeg', 'image/jpeg', '.jpg .jpeg .jfif', { aliases: ['image/jpg', 'image/pjpeg'] }),
  png: type('png', 'image/png', '.png', { aliases: ['image/x-png'] }),
  gif: type('gif', 'image/gif', '.gif'),
  webp: type('webp', 'image/webp', '.webp'),
  avif: type('avif', 'image/avif', '.avif'),
  heic: type('heic', 'image/heic', '.heic', { aliases: ['image/heic-sequence'] }),
  heif: type('heif', 'image/heif', '.heif', { aliases: ['image/heif-sequence'] }),
  bmp: type('bmp', 'image/bmp', '.bmp', { aliases: ['image/x-ms-bmp', 'image/x-bmp'] }),
  tiff: type('tiff', 'image/tiff', '.tif .tiff'),
  ico: type('ico', 'image/x-icon', '.ico', { aliases: ['image/vnd.microsoft.icon'] }),
  svg: type('svg', 'image/svg+xml', '.svg', { optIn }),

  // Video
  mp4: type('mp4', 'video/mp4', '.mp4 .m4v', { aliases: ['video/x-m4v'] }),
  mov: type('mov', 'video/quicktime', '.mov .qt'),
  webm: type('webm', 'video/webm', '.webm'),
  mkv: type('mkv', 'video/x-matroska', '.mkv', { aliases: ['video/matroska'] }),
  avi: type('avi', 'video/x-msvideo', '.avi', { aliases: ['video/avi', 'video/msvideo', 'video/vnd.avi'] }),
  ogv: type('ogv', 'video/ogg', '.ogv'),
  '3gp': type('3gp', 'video/3gpp', '.3gp', { aliases: ['video/3gpp2'] }),
  mpeg: type('mpeg', 'video/mpeg', '.mpg .mpeg'),

  // Audio
  mp3: type('mp3', 'audio/mpeg', '.mp3', { aliases: ['audio/mp3', 'audio/x-mp3', 'audio/mpeg3'] }),
  wav: type('wav', 'audio/wav', '.wav', { aliases: ['audio/x-wav', 'audio/wave', 'audio/vnd.wave'] }),
  ogg: type('ogg', 'audio/ogg', '.ogg .oga .opus', { aliases: ['application/ogg', 'audio/opus'] }),
  m4a: type('m4a', 'audio/mp4', '.m4a', { aliases: ['audio/x-m4a', 'audio/m4a'] }),
  weba: type('weba', 'audio/webm', '.weba .webm'),
  aac: type('aac', 'audio/aac', '.aac', { aliases: ['audio/aacp', 'audio/x-aac'] }),
  flac: type('flac', 'audio/flac', '.flac', { aliases: ['audio/x-flac'] }),
  aiff: type('aiff', 'audio/aiff', '.aiff .aif', { aliases: ['audio/x-aiff'] }),

  // Documents and spreadsheets
  pdf: type('pdf', 'application/pdf', '.pdf', { aliases: ['application/x-pdf'] }),
  rtf: type('rtf', 'application/rtf', '.rtf', { aliases: ['text/rtf'] }),
  docx: type('docx', `${ooxml}.wordprocessingml.document`, '.docx'),
  xlsx: type('xlsx', `${ooxml}.spreadsheetml.sheet`, '.xlsx'),
  pptx: type('pptx', `${ooxml}.presentationml.presentation`, '.pptx'),
  odt: type('odt', `${odf}.text`, '.odt'),
  ods: type('ods', `${odf}.spreadsheet`, '.ods'),
  odp: type('odp', `${odf}.presentation`, '.odp'),
  epub: type('epub', 'application/epub+zip', '.epub'),
  // Older Office files can contain macros, and nothing in the first bytes says whether they do.
  doc: type('doc', 'application/msword', '.doc', { optIn }),
  xls: type('xls', 'application/vnd.ms-excel', '.xls', { optIn }),
  ppt: type('ppt', 'application/vnd.ms-powerpoint', '.ppt', { optIn }),
  docm: type('docm', 'application/vnd.ms-word.document.macroenabled.12', '.docm', { optIn }),
  xlsm: type('xlsm', 'application/vnd.ms-excel.sheet.macroenabled.12', '.xlsm', { optIn }),
  pptm: type('pptm', 'application/vnd.ms-powerpoint.presentation.macroenabled.12', '.pptm', { optIn }),

  // Archives
  zip: type('zip', 'application/zip', '.zip', { aliases: ['application/x-zip-compressed', 'application/x-zip'] }),
  gzip: type('gzip', 'application/gzip', '.gz .tgz', { aliases: ['application/x-gzip'] }),
  tar: type('tar', 'application/x-tar', '.tar'),
  '7z': type('7z', 'application/x-7z-compressed', '.7z'),
  rar: type('rar', 'application/vnd.rar', '.rar', { aliases: ['application/x-rar-compressed', 'application/x-rar'] }),
  bzip2: type('bzip2', 'application/x-bzip2', '.bz2', { aliases: ['application/x-bzip'] }),
  xz: type('xz', 'application/x-xz', '.xz'),

  // Text
  csv: type('csv', 'text/csv', '.csv', {
    text,
    aliases: ['application/csv', 'text/x-csv', 'application/x-csv', 'text/comma-separated-values'],
  }),
  txt: type('txt', 'text/plain', '.txt', { text }),
  markdown: type('markdown', 'text/markdown', '.md .markdown', { text, aliases: ['text/x-markdown'] }),
  json: type('json', 'application/json', '.json', { text, aliases: ['text/json'] }),
  xml: type('xml', 'application/xml', '.xml', { optIn, aliases: ['text/xml'] }),
  html: type('html', 'text/html', '.html .htm', { optIn, aliases: ['application/xhtml+xml'] }),
  javascript: type('javascript', 'text/javascript', '.js .mjs .cjs', {
    text,
    optIn,
    aliases: ['application/javascript', 'application/x-javascript'],
  }),
  css: type('css', 'text/css', '.css', { text, optIn }),

  // Programs. Listed so they are recognised, and rejected, whatever they are labelled as.
  exe: type('exe', 'application/vnd.microsoft.portable-executable', '.exe .dll', {
    optIn,
    aliases: ['application/x-msdownload', 'application/x-dosexec'],
  }),
  elf: type('elf', 'application/x-elf', '.elf .so', { optIn, aliases: ['application/x-executable'] }),
  macho: type('macho', 'application/x-mach-binary', '.dylib', { optIn }),
  script: type('script', 'application/x-sh', '.sh', { optIn, aliases: ['text/x-shellscript'] }),
  jar: type('jar', 'application/java-archive', '.jar', { optIn }),
  apk: type('apk', 'application/vnd.android.package-archive', '.apk', { optIn }),
} satisfies Record<string, BuiltInType>;

export type TypeName = keyof typeof TYPES;

export const ALL_TYPES: readonly BuiltInType[] = Object.values(TYPES);

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const EXTENSION = /^\.[a-z0-9][a-z0-9_+-]*(?:\.[a-z0-9_+-]+)*$/;

export const isMime = (value: string): boolean => MIME.test(value);
export const isExtension = (value: string): boolean => EXTENSION.test(value);

/** Describes a kind of file this package does not know, for use in `accept`. */
export const defineFileType = (definition: FileType): FileType => {
  const { name, mime, extensions, aliases = [], matches } = definition;
  if (typeof name !== 'string' || name === '') throw new TypeError('A file type needs a name');

  const mimes = [mime, ...aliases].map((value) => String(value).toLowerCase());
  const invalidMime = mimes.find((value) => !isMime(value));
  if (invalidMime !== undefined) throw new TypeError(`File type ${name}: '${invalidMime}' is not a MIME type`);

  if (!Array.isArray(extensions) || extensions.length === 0) {
    throw new TypeError(`File type ${name}: at least one extension is required`);
  }
  const normalized = extensions.map((value) => String(value).toLowerCase());
  const invalidExtension = normalized.find((value) => !isExtension(value));
  if (invalidExtension !== undefined) {
    throw new TypeError(`File type ${name}: '${invalidExtension}' is not an extension. Use a form like '.glb'`);
  }
  if (matches !== undefined && typeof matches !== 'function') {
    throw new TypeError(`File type ${name}: matches must be a function`);
  }

  return Object.freeze({
    name,
    mime: mimes[0] as string,
    extensions: normalized,
    aliases: mimes.slice(1),
    ...(matches && { matches }),
  });
};
