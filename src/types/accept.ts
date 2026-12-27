import { ALL_TYPES, BuiltInType, FileType, TYPES, TypeName, defineFileType, isExtension, isMime } from './registry';

const PRESETS = {
  image: ['jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'tiff'],
  video: ['mp4', 'mov', 'webm', 'mkv', 'avi', 'ogv', '3gp', 'mpeg'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'weba', 'aac', 'flac', 'aiff'],
  document: ['pdf', 'docx', 'pptx', 'odt', 'odp', 'rtf', 'txt'],
  spreadsheet: ['xlsx', 'ods'],
  archive: ['zip', 'gzip', 'tar', '7z', 'rar', 'bzip2', 'xz'],
  csv: ['csv'],
  pdf: ['pdf'],
} satisfies Record<string, readonly TypeName[]>;

export type Preset = keyof typeof PRESETS;

/** A preset, MIME type, wildcard such as `image/*`, extension such as `.csv`, or custom type. */
export type AcceptItem = Preset | `${string}/${string}` | `.${string}` | FileType;

/** What a field accepts. `'any'` turns type checking off, and has to be asked for. */
export type Accept = 'any' | AcceptItem | readonly AcceptItem[];

export interface CompiledAccept {
  readonly any: boolean;
  readonly types: readonly FileType[];
}

const isPreset = (item: string): item is Preset => Object.hasOwn(PRESETS, item);

const expand = (item: AcceptItem): readonly FileType[] => {
  if (typeof item === 'object' && item !== null) return [defineFileType(item)];
  if (typeof item !== 'string') throw new TypeError(`accept: ${String(item)} is not a file type`);
  if (isPreset(item)) return PRESETS[item].map((name) => TYPES[name]);

  const label = item.toLowerCase();
  if (label === 'any' || label === '*/*') throw new TypeError("accept: to allow every file, use accept: 'any' on its own");

  if (/^[a-z]+\/\*$/.test(label)) {
    const known = ALL_TYPES.filter((type) => type.mime.startsWith(label.slice(0, -1)) && !type.optIn);
    if (known.length === 0) throw new TypeError(`accept: no known file types match '${item}'. List the exact types`);
    return known;
  }

  if (isMime(label)) {
    const known = ALL_TYPES.filter((type) => type.mime === label || type.aliases?.includes(label));
    return known.length > 0 ? known : [{ name: label, mime: label, extensions: [''] }];
  }
  if (isExtension(label)) {
    const known = ALL_TYPES.filter((type) => type.extensions.includes(label));
    return known.length > 0 ? known : [{ name: label, mime: 'application/octet-stream', extensions: [label] }];
  }
  throw new TypeError(
    `accept: '${item}' is not a preset (${Object.keys(PRESETS).join(
      ', ',
    )}), a MIME type, or an extension starting with a dot`,
  );
};

/** Turns `accept` into a list of types once, when the route is defined. Throws if it is missing or wrong. */
export const compileAccept = (accept: Accept): CompiledAccept => {
  if (accept === 'any') return { any: true, types: [] };
  const items = Array.isArray(accept) ? (accept as readonly AcceptItem[]) : [accept as AcceptItem];
  if (accept === undefined || items.length === 0) {
    throw new TypeError("accept is required. List the file types to allow, or use 'any' to allow every file");
  }
  return { any: false, types: [...new Set(items.flatMap(expand))] };
};

export const isTextType = (type: FileType): boolean => (type as BuiltInType).text === true;

/** Whether a file of this type can be recognised from its content. */
export const isRecognisable = (type: FileType): boolean =>
  type.matches !== undefined || (ALL_TYPES as readonly FileType[]).includes(type);
