import type { TypeName } from '../registry';

/** Bytes that never appear in text. This and the tags below are from the WHATWG MIME sniffing standard. */
// eslint-disable-next-line no-control-regex
const BINARY = /[\u0000-\u0008\u000b\u000e-\u001a\u001c-\u001f]/;
const HTML =
  /^<(?:!doctype\s+html|html|head|script|iframe|h1|div|font|table|a|style|title|b|body|br|p|img|link|meta|form|object|embed)[\s>/]/i;
const TAG = /^<[a-z!?/]/i;
const PHP = /^<\?(?:php|=)/;
const SVG_ROOT = /^<(?:!doctype\s+)?(?:[a-z][\w-]*:)?svg[\s>]/;
const SVG_ANYWHERE = /<(?:[a-z][\w-]*:)?svg[\s>]/i;

const readText = (head: Buffer): string => {
  if (head[0] === 0xff && head[1] === 0xfe) return head.subarray(2).toString('utf16le');
  if (head[0] === 0xfe && head[1] === 0xff) {
    const even = head.subarray(2, head.length - (head.length % 2));
    return Buffer.from(even).swap16().toString('utf16le');
  }
  return head.toString('latin1', head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0);
};

/** Undefined if it is not text. Spreadsheets still export CSV in legacy encodings, so any is accepted. */
export const decodeText = (head: Buffer): string | undefined => {
  const content = readText(head);
  return BINARY.test(content) ? undefined : content;
};

/** A loop and not a regular expression, so hostile input cannot slow it down. */
const skipPreamble = (content: string): number => {
  let index = 0;
  for (;;) {
    while (index < content.length && content.charCodeAt(index) <= 0x20) index += 1;
    const close = content.startsWith('<!--', index) ? '-->' : content.startsWith('<?xml', index) ? '?>' : undefined;
    if (!close) return index;
    const end = content.indexOf(close, index);
    if (end === -1) return index;
    index = end + close.length;
  }
};

export const sniffActiveText = (content: string): TypeName | undefined => {
  if (content.startsWith('#!')) return 'script';

  const start = skipPreamble(content);
  const opening = content.slice(start, start + 256).toLowerCase();
  if (!TAG.test(opening)) return undefined;
  if (SVG_ROOT.test(opening)) return 'svg';
  if (PHP.test(opening)) return 'script';
  if (HTML.test(opening)) return 'html';
  return SVG_ANYWHERE.test(content) ? 'svg' : 'xml';
};

/** Some formats start with bytes the sender chooses, so a valid file can also be a page or script. */
export const startsActive = (head: Buffer): boolean => sniffActiveText(readText(head)) !== undefined;
