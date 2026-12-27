import type { UploadErrorCode } from '../errors';
import { CompiledAccept, isRecognisable, isTextType } from './accept';
import { detect } from './detect';
import { ALL_TYPES, FileType, TYPES, isExtension } from './registry';
import { decodeText } from './text';

/**
 * How a file's type was established.
 * - `signature`: the bytes identify this type.
 * - `container`: the bytes match a format this type uses, but the exact type comes from the label.
 * - `heuristic`: the content is consistent with this type, which has no signature.
 * - `none`: the content was not checked against this type.
 */
export type Verification = 'signature' | 'container' | 'heuristic' | 'none';

export interface ResolvedType {
  mimetype: string;
  extension: string;
  verification: Verification;
}

/** What the client says the file is. Used to choose between possibilities, never as proof. */
export interface FileLabel {
  filename: string;
  mimetype: string;
}

export type Resolution = { ok: true; type: ResolvedType } | { ok: false; code: UploadErrorCode };

const UNKNOWN: ResolvedType = { mimetype: 'application/octet-stream', extension: '', verification: 'none' };

const accepted = (type: FileType, verification: Verification): Resolution => ({
  ok: true,
  type: { mimetype: type.mime, extension: type.extensions[0] ?? '', verification },
});

const extensionOf = (filename: string): string => {
  const dot = filename.lastIndexOf('.');
  const extension = dot === -1 ? '' : filename.slice(dot).toLowerCase();
  return isExtension(extension) ? extension : '';
};

/** Finds the type the client's label points to. The extension wins, because browsers often get the MIME type wrong. */
const findLabelled = <T extends FileType>(types: readonly T[], label: FileLabel): T | undefined => {
  const name = label.filename.toLowerCase();
  const extension = extensionOf(name);
  const mime = (label.mimetype.split(';')[0] as string).trim().toLowerCase();
  const byMime = types.filter((type) => type.mime === mime || type.aliases?.includes(mime));
  const byExtension = types.filter((type) =>
    type.extensions.some((candidate) => candidate !== '' && (candidate === extension || name.endsWith(candidate))),
  );
  const agreed = byExtension.find((type) => byMime.includes(type));
  if (agreed) return agreed;

  // .webm can be audio or video. If both parts of the label name a type that is not allowed, believe them.
  const elsewhere = ALL_TYPES.some(
    (type) => type.extensions.includes(extension) && (type.mime === mime || type.aliases?.includes(mime)),
  );
  if (elsewhere) return undefined;
  return byExtension[0] ?? byMime.find((type) => type.mime !== UNKNOWN.mimetype);
};

/** Decides whether a file is allowed and what it is, from its first bytes. */
export const resolveType = (head: Buffer, label: FileLabel, accept: CompiledAccept): Resolution => {
  const allowed = accept.any ? ALL_TYPES : accept.types;
  const labelled = findLabelled(allowed, label);

  if (head.length === 0) {
    if (accept.any) return { ok: true, type: UNKNOWN };
    return labelled ? accepted(labelled, 'none') : { ok: false, code: 'TYPE_NOT_ALLOWED' };
  }

  const custom = allowed.find((type) => type.matches?.(head) === true);
  if (custom) return accepted(custom, 'signature');

  const rejected: Resolution = { ok: false, code: labelled ? 'TYPE_MISMATCH' : 'TYPE_NOT_ALLOWED' };
  const detection = detect(head);
  if (detection) {
    const { certainty } = detection;
    const exact: FileType | undefined = detection.type && TYPES[detection.type];
    const possible: readonly FileType[] = detection.possible.map((name) => TYPES[name]);

    // A label admitting to macros or programs is believed, even where the bytes seen cannot confirm it.
    const claimed = findLabelled(ALL_TYPES, label);
    if (claimed?.optIn && possible.includes(claimed) && !allowed.includes(claimed)) {
      return { ok: false, code: 'TYPE_NOT_ALLOWED' };
    }

    if (exact && labelled === exact) return accepted(exact, certainty);
    if (labelled && possible.includes(labelled)) return accepted(labelled, 'container');
    if (exact && allowed.includes(exact)) return accepted(exact, certainty);
    if (accept.any) return { ok: true, type: UNKNOWN };
    // The content is a known type that is not allowed here, whatever the label says.
    return { ok: false, code: 'TYPE_NOT_ALLOWED' };
  }

  if (decodeText(head) !== undefined) {
    if (labelled && isTextType(labelled)) return accepted(labelled, 'heuristic');
    if (accept.any) return accepted(TYPES.txt, 'heuristic');
  }

  if (accept.any) return { ok: true, type: UNKNOWN };
  if (labelled && !isRecognisable(labelled)) return accepted(labelled, 'none');
  return rejected;
};
