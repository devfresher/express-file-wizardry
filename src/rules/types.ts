import type { Request } from 'express';
import type { Accept, CompiledAccept, Verification } from '../file-types/types';
import type { Size } from '../utils/size';

export interface FileMeta {
  fieldname: string;
  /** Name sent by the client. Untrusted: escape it in HTML, and never use it as a path. */
  originalname: string;
  /** Type established by this package. See `verification` for how. */
  mimetype: string;
  /** Type claimed by the client. Untrusted. */
  clientMimetype: string;
  /** Extension for `mimetype`, with the dot. Never taken from the client's file name. Empty if unknown. */
  extension: string;
  verification: Verification;
}

/** Chooses where a file is stored. `id` is random and unique. */
export type KeyFn = (context: { req: Request; file: FileMeta; id: string }) => string | Promise<string>;

export interface FileRule {
  /** File types to allow. Required. */
  accept: Accept;
  /** Largest size of each file. Default: 10mb. */
  maxSize?: Size;
  /** Allow the request to leave this file out. Default: false. */
  optional?: boolean;
  /** Allow files of 0 bytes. Default: false. */
  allowEmpty?: boolean;
  key?: KeyFn;
}

export interface ArrayRule extends FileRule {
  /** Most files allowed in this field. Default: 10 for `array`. A `fields` rule without it takes one file. */
  maxFiles?: number;
}

export interface CompiledRule {
  readonly field: string;
  readonly accept: CompiledAccept;
  readonly maxSize: number;
  readonly multiple: boolean;
  readonly maxFiles: number;
  readonly optional: boolean;
  readonly allowEmpty: boolean;
  readonly key?: KeyFn;
}
