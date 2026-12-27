import type { TypeName } from './registry';

// Bytes that never appear in text, from the WHATWG MIME sniffing standard.
// eslint-disable-next-line no-control-regex
const BINARY = /[\u0000-\u0008\u000b\u000e-\u001a\u001c-\u001f]/;

/** Reads bytes as text, whether or not they are, in the encoding their byte order mark names. */
const readText = (head: Buffer): string => {
  if (head[0] === 0xff && head[1] === 0xfe) return head.subarray(2).toString('utf16le');
  if (head[0] === 0xfe && head[1] === 0xff) {
    const even = head.subarray(2, head.length - (head.length % 2));
    return Buffer.from(even).swap16().toString('utf16le');
  }
  return head.toString('latin1', head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0);
};

/**
 * Decodes the start of a file, or returns undefined if it is not text.
 * Any single-byte encoding is accepted, because spreadsheets still export CSV in legacy ones.
 */
export const decodeText = (head: Buffer): string | undefined => {
  const content = readText(head);
  return BINARY.test(content) ? undefined : content;
};

/** Skips whitespace, comments and XML declarations. Linear, so hostile input cannot slow it down. */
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

// Tags the WHATWG MIME sniffing standard treats as HTML.
const HTML =
  /^<(?:!doctype\s+html|html|head|script|iframe|h1|div|font|table|a|style|title|b|body|br|p|img|link|meta|form|object|embed)[\s>/]/i;

/** Recognises text that a browser or shell could run. Undefined means ordinary text. */
export const sniffActiveText = (content: string): TypeName | undefined => {
  if (content.startsWith('#!')) return 'script';

  const start = skipPreamble(content);
  if (!/^<[a-z!?/]/i.test(content.slice(start, start + 2))) return undefined;

  const opening = content.slice(start, start + 256).toLowerCase();
  if (/^<(?:!doctype\s+)?(?:[a-z][\w-]*:)?svg[\s>]/.test(opening)) return 'svg';
  if (/^<\?(?:php|=)/.test(opening)) return 'script';
  if (HTML.test(opening)) return 'html';
  // An SVG root can follow a long DOCTYPE.
  return /<(?:[a-z][\w-]*:)?svg[\s>]/i.test(content) ? 'svg' : 'xml';
};

/**
 * Whether a file starts like a page or script, even if binary data follows. Some formats start with bytes
 * the sender can choose, so a file can be valid in such a format and also run.
 */
export const startsActive = (head: Buffer): boolean => sniffActiveText(readText(head)) !== undefined;
