import type { TypeName } from '../registry';
import type { Detection } from '../types';
import { ascii, found, startsWith } from './helpers';
import { OfficeList, OfficeType, readContentTypes } from './office';

const LOCAL_HEADER = 'PK\u0003\u0004';
const LOCAL_HEADER_BYTES = 30;
/** An empty archive or a split marker can come before the first entry. */
const ZIP_STARTS = ['504b0304', '504b0506', '504b0708'];

const OPEN_DOCUMENT_MIMES: ReadonlyMap<string | undefined, TypeName> = new Map([
  ['application/vnd.oasis.opendocument.text', 'odt'],
  ['application/vnd.oasis.opendocument.spreadsheet', 'ods'],
  ['application/vnd.oasis.opendocument.presentation', 'odp'],
  ['application/epub+zip', 'epub'],
]);
const OFFICE_FOLDERS: readonly (readonly [folder: string, type: OfficeType])[] = [
  ['word/', 'docx'],
  ['xl/', 'xlsx'],
  ['ppt/', 'pptx'],
];
const MACRO_VERSION = { docx: 'docm', xlsx: 'xlsm', pptx: 'pptm' } as const;

const WITH_MACROS: readonly TypeName[] = Object.values(MACRO_VERSION);
const PROGRAMS: readonly TypeName[] = ['jar', 'apk'];
const DOCUMENTS: readonly TypeName[] = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'];

const OFFICE_FILE = /\.(?:(?:do[ct]|xl[sta]|pp[tsa]|pot)[xm]|od[tsp]|epub|zip)$/i;
const OFFICE_PART = /^(?:\[Content_Types\]|_rels\/|word\/|xl\/|ppt\/|docProps\/|customXml\/|mimetype$)/i;
const CONTENT_TYPES = /^\[Content_Types\]\.xml$/i;
const MACRO_PART = /vbaProject\.bin$/i;
const JAR_MANIFEST = /^META-INF\/MANIFEST\.MF/i;

const SUSPICIOUS: Detection = { possible: WITH_MACROS, certainty: 'signature' };

interface ZipEntries {
  readonly names: readonly string[];
  /** The list of contents, and that of an uncompressed Office file inside this one. */
  readonly lists: readonly OfficeList[];
  readonly hasUnreadList: boolean;
}

const readEntries = (head: Buffer, first: number): ZipEntries => {
  const names: string[] = [];
  const lists: OfficeList[] = [];
  let listCount = 0;
  let at = first;
  while (at !== -1 && at + LOCAL_HEADER_BYTES <= head.length) {
    const name = ascii(head, at + LOCAL_HEADER_BYTES, head.readUInt16LE(at + 26));
    if (CONTENT_TYPES.test(name)) {
      listCount += 1;
      // Two at most, or a small file could make us read the same data many times.
      const isInner = listCount === 2 && names.some((earlier) => OFFICE_FILE.test(earlier));
      if (listCount === 1 || isInner) lists.push(readContentTypes(head, at));
    }
    names.push(name);
    at = head.indexOf(LOCAL_HEADER, at + 4, 'latin1');
  }
  return { names, lists, hasUnreadList: listCount > lists.length };
};

/** If so, the entries that follow belong to the file inside. */
const isArchiveOfOfficeFiles = (names: readonly string[]): boolean => {
  const fileInside = names.findIndex((name) => OFFICE_FILE.test(name));
  const ownPart = names.findIndex((name) => OFFICE_PART.test(name));
  return fileInside !== -1 && (ownPart === -1 || fileInside < ownPart);
};

const readMimetypeEntry = (head: Buffer, first: number, names: readonly string[]): TypeName | undefined => {
  if (names[0] !== 'mimetype' || head.readUInt16LE(first + 8) !== 0) return undefined;
  const start = first + LOCAL_HEADER_BYTES + 'mimetype'.length + head.readUInt16LE(first + 28);
  return OPEN_DOCUMENT_MIMES.get(/^application\/[a-z.+-]+/.exec(ascii(head, start, 80))?.[0]);
};

const officeTypeFromFolders = (names: readonly string[]): OfficeType | undefined =>
  OFFICE_FOLDERS.find(([folder]) => names.some((name) => name.startsWith(folder)))?.[1];

export const detectZip = (head: Buffer): Detection | undefined => {
  if (!ZIP_STARTS.some((hex) => startsWith(head, hex))) return undefined;
  const first = head.indexOf(LOCAL_HEADER, 0, 'latin1');
  if (first === -1) return found('zip');
  const { names, lists, hasUnreadList } = readEntries(head, first);

  // First, because Java and Android run these whatever else is in the file.
  if (names.includes('AndroidManifest.xml')) return found('apk');
  if (names[0] === 'META-INF/' || names.some((name) => JAR_MANIFEST.test(name))) return found('jar');
  if (isArchiveOfOfficeFiles(names)) return found('zip', [...WITH_MACROS, ...PROGRAMS]);

  const [list, inner] = lists;
  // No Office program writes two lists of its own, and readers differ in which one they use.
  if (hasUnreadList || list?.suspicious || inner?.suspicious || inner?.macros) return SUSPICIOUS;

  const hasMacroPart = names.some((name) => MACRO_PART.test(name));
  const openDocument = readMimetypeEntry(head, first, names);
  if (openDocument) {
    if (list || hasMacroPart) return SUSPICIOUS;
    // OpenDocument has no separate type for files with macros.
    return { type: openDocument, possible: [], certainty: openDocument === 'epub' ? 'signature' : 'container' };
  }

  const isOffice = list !== undefined || names.includes('_rels/.rels');
  const office = list?.type ?? (isOffice ? officeTypeFromFolders(names) : undefined);
  if (office) {
    const macroVersion = MACRO_VERSION[office];
    if (hasMacroPart || list?.macros) return found(macroVersion);
    const sawEverything = list?.complete && !inner;
    return { type: office, possible: [macroVersion], certainty: sawEverything ? 'signature' : 'container' };
  }
  return found('zip', hasMacroPart ? WITH_MACROS : [...DOCUMENTS, ...WITH_MACROS, ...PROGRAMS]);
};
