import { constants, inflateRawSync } from 'zlib';

/** Real lists are a few kilobytes. The limit stops a small file from expanding into a huge one. */
const MAX_LIST_BYTES = 256 * 1024;
const DEFLATED = 8;
// The start of whatever follows an entry's data. XML cannot contain these bytes.
// eslint-disable-next-line no-control-regex
const NEXT_RECORD = /PK[\u0001-\u0008]/;

type OfficeType = 'docx' | 'xlsx' | 'pptx' | 'docm' | 'xlsm' | 'pptm';

const MAIN_PARTS: readonly (readonly [contentType: RegExp, type: OfficeType])[] = [
  [/ms-word\.document\.macroEnabled\.main\+xml/i, 'docm'],
  [/ms-excel\.sheet\.macroEnabled\.main\+xml/i, 'xlsm'],
  [/ms-powerpoint\.presentation\.macroEnabled\.main\+xml/i, 'pptm'],
  [/wordprocessingml\.document\.main\+xml/i, 'docx'],
  [/spreadsheetml\.sheet\.main\+xml/i, 'xlsx'],
  [/presentationml\.presentation\.main\+xml/i, 'pptx'],
];
const WITH_MACROS = { docx: 'docm', xlsx: 'xlsm', pptx: 'pptm', docm: 'docm', xlsm: 'xlsm', pptm: 'pptm' } as const;

export interface OfficeList {
  readonly type?: OfficeType;
  /** The whole list was read, so it would have shown any macros. */
  readonly complete: boolean;
  /** Written in a way no Office program does, which could hide macros. */
  readonly suspicious?: boolean;
}

const inflate = (data: Buffer): { list: Buffer; complete: boolean } => {
  const options = { maxOutputLength: MAX_LIST_BYTES };
  try {
    return { list: inflateRawSync(data, options), complete: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'Z_BUF_ERROR') throw error;
    // The end is missing, because only the start of the file is available.
    return { list: inflateRawSync(data, { ...options, finishFlush: constants.Z_SYNC_FLUSH }), complete: false };
  }
};

/**
 * An uncompressed list ends where the next part of the ZIP starts. The size in the header is not used: it
 * is 0 in files written to a stream, and could be set to hide the end of the list.
 */
const readStored = (data: Buffer): { list: Buffer; complete: boolean } => {
  const text = data.toString('latin1');
  const next = text.search(NEXT_RECORD);
  const end = text.lastIndexOf('>', next === -1 ? undefined : next) + 1;
  return { list: data.subarray(0, end), complete: next !== -1 };
};

/**
 * Reads the list of contents at the start of an Office file, which names its type and any macros.
 * This is the only thing this package ever decompresses. `at` is where the ZIP entry starts.
 */
export const readContentTypes = (head: Buffer, at: number): OfficeList => {
  const data = head.subarray(at + 30 + head.readUInt16LE(at + 26) + head.readUInt16LE(at + 28));
  let result: { list: Buffer; complete: boolean };
  try {
    result = head.readUInt16LE(at + 8) === DEFLATED ? inflate(data) : readStored(data);
  } catch (error) {
    return { complete: false, suspicious: (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' };
  }

  const { list, complete } = result;
  const text = list.toString('latin1');
  // Plain ASCII in practice. Zero bytes mean UTF-16, and "&#" spells out characters by number.
  if (text.includes('\0') || text.includes('&#')) return { complete, suspicious: true };
  const type = MAIN_PARTS.find(([contentType]) => contentType.test(text))?.[1];
  // Templates, add-ins and slide shows with macros have types of their own.
  if (!type) return { complete: false, suspicious: /macroEnabled|vbaProject/i.test(text) };
  return { type: /vbaProject/i.test(text) ? WITH_MACROS[type] : type, complete };
};
