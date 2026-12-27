import { constants, inflateRawSync } from 'zlib';

/** Real lists are a few kilobytes. The limit stops a small file from expanding into a huge one. */
const MAX_LIST_BYTES = 256 * 1024;
const DEFLATED = 8;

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

/**
 * Reads the list of contents at the start of an Office file, which names its type and any macros.
 * This is the only thing this package ever decompresses. `at` is where the ZIP entry starts.
 */
export const readContentTypes = (head: Buffer, at: number): OfficeType | undefined => {
  const start = at + 30 + head.readUInt16LE(at + 26) + head.readUInt16LE(at + 28);
  let list = head.subarray(start);
  if (head.readUInt16LE(at + 8) === DEFLATED) {
    try {
      // The end may be missing, because only the start of the file is available.
      list = inflateRawSync(list, { maxOutputLength: MAX_LIST_BYTES, finishFlush: constants.Z_SYNC_FLUSH });
    } catch {
      return undefined;
    }
  }

  const text = list.toString('latin1');
  const type = MAIN_PARTS.find(([contentType]) => contentType.test(text))?.[1];
  return type && (/vbaProject/i.test(text) ? WITH_MACROS[type] : type);
};
