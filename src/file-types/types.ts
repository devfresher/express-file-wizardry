import type { UploadErrorCode } from '../errors';
import type { Preset } from './presets';
import type { TypeName } from './registry';

/** A kind of file. Create your own with `defineFileType`. */
export interface FileType {
  readonly name: string;
  readonly mime: string;
  /** Lowercase, with the dot. The first one is used for stored files. */
  readonly extensions: readonly string[];
  /** Other MIME types browsers send for this kind of file. */
  readonly aliases?: readonly string[];
  /**
   * Checks the first bytes of the file. `head` is the whole file if it is shorter than 4,100 bytes, and
   * otherwise at least 4,100 bytes, often more. Without it, only the client's label is compared and the
   * file is reported as `verification: 'none'`.
   */
  readonly matches?: (head: Buffer) => boolean;
}

export interface BuiltInType extends FileType {
  /** Can carry scripts, macros or programs, so it is never part of a preset or wildcard. */
  readonly optIn?: boolean;
  /** Has no signature, so the client's label decides between text types. */
  readonly text?: boolean;
}

/** A preset, MIME type, wildcard such as `image/*`, extension such as `.csv`, or custom type. */
export type AcceptItem = Preset | `${string}/${string}` | `.${string}` | FileType;

/** What a field accepts. `'any'` turns type checking off, and has to be asked for. */
export type Accept = 'any' | AcceptItem | readonly AcceptItem[];

export interface CompiledAccept {
  readonly any: boolean;
  readonly types: readonly FileType[];
}

/**
 * How a file's type was established.
 * - `signature`: the bytes identify this type.
 * - `container`: the bytes match a format this type uses, but the exact type comes from the label.
 * - `heuristic`: the content is consistent with this type, which has no signature.
 * - `none`: the content was not checked against this type.
 */
export type Verification = 'signature' | 'container' | 'heuristic' | 'none';

export interface Detection {
  /** Missing when several types share the format and none is the general case. */
  readonly type?: TypeName;
  /** More specific types the bytes seen so far cannot rule out. */
  readonly possible: readonly TypeName[];
  /** `container` means a more dangerous type using the same format could not be ruled out. */
  readonly certainty: Exclude<Verification, 'none'>;
}

/** What the client says the file is. Used to choose between possibilities, never as proof. */
export interface FileLabel {
  filename: string;
  mimetype: string;
}

export interface ResolvedType {
  mimetype: string;
  extension: string;
  verification: Verification;
}

export type Resolution = { ok: true; type: ResolvedType } | { ok: false; code: UploadErrorCode };
