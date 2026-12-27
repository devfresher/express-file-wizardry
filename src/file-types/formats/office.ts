import { constants, inflateRawSync } from 'zlib';
import { KB } from '../../constants';

/** Real lists are a few kilobytes. This stops a small file from expanding into a huge one. */
const MAX_LIST_BYTES = 256 * KB;
const DEFLATED = 8;
// eslint-disable-next-line no-control-regex
const NEXT_RECORD = /PK[\u0001-\u0008]/;

export type OfficeType = 'docx' | 'xlsx' | 'pptx';

const MAIN_PARTS: readonly (readonly [contentType: RegExp, type: OfficeType, macros: boolean])[] = [
  [/ms-word\.document\.macroEnabled\.main\+xml/i, 'docx', true],
  [/ms-excel\.sheet\.macroEnabled\.main\+xml/i, 'xlsx', true],
  [/ms-powerpoint\.presentation\.macroEnabled\.main\+xml/i, 'pptx', true],
  [/wordprocessingml\.document\.main\+xml/i, 'docx', false],
  [/spreadsheetml\.sheet\.main\+xml/i, 'xlsx', false],
  [/presentationml\.presentation\.main\+xml/i, 'pptx', false],
];

export interface OfficeList {
  readonly type?: OfficeType;
  readonly macros?: boolean;
  /** The whole list was read. */
  readonly complete: boolean;
  /** Written in a way no Office program does, which could hide macros. */
  readonly suspicious?: boolean;
}

interface ListContent {
  text: string;
  complete: boolean;
}

const readDeflated = (data: Buffer): ListContent => {
  const options = { maxOutputLength: MAX_LIST_BYTES };
  try {
    return { text: inflateRawSync(data, options).toString('latin1'), complete: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'Z_BUF_ERROR') throw error;
    const start = inflateRawSync(data, { ...options, finishFlush: constants.Z_SYNC_FLUSH });
    return { text: start.toString('latin1'), complete: false };
  }
};

/** Ignores the size in the header, which is 0 in streamed files and could be set to hide part of the list. */
const readStored = (data: Buffer): ListContent => {
  const text = data.toString('latin1');
  const next = text.search(NEXT_RECORD);
  const end = text.lastIndexOf('>', next === -1 ? undefined : next) + 1;
  return { text: text.slice(0, end), complete: next !== -1 };
};

/** Reads the list that names the type of an Office file and any macros. Nothing else is ever decompressed. */
export const readContentTypes = (head: Buffer, at: number): OfficeList => {
  const data = head.subarray(at + 30 + head.readUInt16LE(at + 26) + head.readUInt16LE(at + 28));
  let content: ListContent;
  try {
    content = head.readUInt16LE(at + 8) === DEFLATED ? readDeflated(data) : readStored(data);
  } catch (error) {
    return { complete: false, suspicious: (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' };
  }

  const { text, complete } = content;
  // UTF-16 or characters spelled out by number, which could hide the names looked for below.
  if (text.includes('\0') || text.includes('&#')) return { complete, suspicious: true };
  const [, type, macros] = MAIN_PARTS.find(([contentType]) => contentType.test(text)) ?? [];
  // Templates, add-ins and slide shows with macros have types of their own.
  if (!type) return { complete: false, suspicious: /macroEnabled|vbaProject/i.test(text) };
  return { type, macros: macros || /vbaProject/i.test(text), complete };
};
