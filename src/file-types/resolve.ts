import { OCTET_STREAM } from '../constants';
import { detect } from './detect';
import { decodeText } from './formats/text';
import { ALL_TYPES, TYPES, hasMime } from './registry';
import type { BuiltInType, CompiledAccept, Detection, FileLabel, FileType, Resolution, Verification } from './types';

const UNKNOWN: Resolution = { ok: true, type: { mimetype: OCTET_STREAM, extension: '', verification: 'none' } };
const NOT_ALLOWED: Resolution = { ok: false, code: 'TYPE_NOT_ALLOWED' };
const MISMATCH: Resolution = { ok: false, code: 'TYPE_MISMATCH' };

const accepted = (type: FileType, verification: Verification): Resolution => ({
  ok: true,
  type: { mimetype: type.mime, extension: type.extensions[0] ?? '', verification },
});

const isText = (type: BuiltInType): boolean => type.text === true;
const isBuiltIn = (type: FileType): boolean => (ALL_TYPES as readonly FileType[]).includes(type);
const hasExtensionOf = (type: FileType, filename: string): boolean =>
  type.extensions.some((extension) => extension !== '' && filename.endsWith(extension));

/** The extension wins, because browsers often get the MIME type wrong. */
const findLabelled = (types: readonly FileType[], label: FileLabel): FileType | undefined => {
  const filename = label.filename.toLowerCase();
  const mime = (label.mimetype.split(';')[0] as string).trim().toLowerCase();
  const agrees = (type: FileType): boolean => hasExtensionOf(type, filename) && hasMime(type, mime);

  const agreed = types.find(agrees);
  if (agreed) return agreed;
  // .webm can be audio or video. If both parts of the label name a type that is not allowed, believe them.
  if (ALL_TYPES.some(agrees)) return undefined;
  return (
    types.find((type) => hasExtensionOf(type, filename)) ??
    types.find((type) => hasMime(type, mime) && type.mime !== OCTET_STREAM)
  );
};

const resolveDetected = (
  { type, possible, certainty }: Detection,
  label: FileLabel,
  allowed: readonly FileType[],
  labelled: FileType | undefined,
): Resolution => {
  const exact: FileType | undefined = type && TYPES[type];
  const isPossible = (candidate: FileType): boolean => possible.some((name) => TYPES[name] === candidate);

  // A label that admits to macros or programs is believed.
  const claimed: BuiltInType | undefined = findLabelled(ALL_TYPES, label);
  if (claimed?.optIn && isPossible(claimed) && !allowed.includes(claimed)) return NOT_ALLOWED;

  if (exact && labelled === exact) return accepted(exact, certainty);
  if (labelled && isPossible(labelled)) return accepted(labelled, 'container');
  if (exact && allowed.includes(exact)) return accepted(exact, certainty);
  return NOT_ALLOWED;
};

const resolveContent = (head: Buffer, label: FileLabel, accept: CompiledAccept): Resolution => {
  const labelled = findLabelled(accept.types, label);
  if (head.length === 0) return labelled && !accept.any ? accepted(labelled, 'none') : NOT_ALLOWED;

  const custom = accept.types.find((type) => type.matches?.(head) === true);
  if (custom) return accepted(custom, 'signature');

  const detection = detect(head);
  if (detection) return resolveDetected(detection, label, accept.types, labelled);

  if (decodeText(head) !== undefined) {
    if (labelled && isText(labelled)) return accepted(labelled, 'heuristic');
    if (accept.any) return accepted(TYPES.txt, 'heuristic');
  }
  if (!labelled) return NOT_ALLOWED;
  const isCheckable = isBuiltIn(labelled) || labelled.matches !== undefined;
  return isCheckable ? MISMATCH : accepted(labelled, 'none');
};

export const resolveType = (head: Buffer, label: FileLabel, accept: CompiledAccept): Resolution => {
  const resolution = resolveContent(head, label, accept);
  return accept.any && !resolution.ok ? UNKNOWN : resolution;
};
