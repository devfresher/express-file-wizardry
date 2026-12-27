import type { Request } from 'express';
import { Size, parseSize } from './size';
import { Accept, CompiledAccept, compileAccept } from './types/accept';
import type { Verification } from './types/resolve';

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
  /** Most files allowed in this field. Default: 10. */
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

export const DEFAULT_MAX_SIZE: Size = '10mb';
export const DEFAULT_MAX_FILES = 10;
const TEXT_ALLOWANCE = 1024 ** 2;

const OPTIONS = ['accept', 'maxSize', 'optional', 'allowEmpty', 'key'];

/** Validates a rule when the route is defined, so mistakes fail at startup and not on a request. */
export const compileRule = (field: string, rule: FileRule | ArrayRule, multiple: boolean): CompiledRule => {
  if (typeof field !== 'string' || field === '') throw new TypeError('A field name is required');
  try {
    if (typeof rule !== 'object' || rule === null) throw new TypeError('a rule object with accept is required');

    // A misspelt limit would otherwise be ignored without anyone noticing.
    const known = multiple ? [...OPTIONS, 'maxFiles'] : OPTIONS;
    const unknown = Object.keys(rule).find((option) => !known.includes(option));
    if (unknown !== undefined) throw new TypeError(`unknown option '${unknown}'. Options are ${known.join(', ')}`);

    const { accept, maxSize = DEFAULT_MAX_SIZE, optional = false, allowEmpty = false, key } = rule;
    const { maxFiles = DEFAULT_MAX_FILES } = rule as ArrayRule;
    if (typeof optional !== 'boolean') throw new TypeError('optional must be true or false');
    if (typeof allowEmpty !== 'boolean') throw new TypeError('allowEmpty must be true or false');
    if (key !== undefined && typeof key !== 'function') throw new TypeError('key must be a function');
    if (!Number.isSafeInteger(maxFiles) || maxFiles < 1) throw new TypeError('maxFiles must be a whole number above 0');

    return {
      field,
      accept: compileAccept(accept),
      maxSize: parseSize(maxSize, 'maxSize'),
      multiple,
      maxFiles: multiple ? maxFiles : 1,
      optional,
      allowEmpty,
      ...(key && { key }),
    };
  } catch (error) {
    throw new TypeError(`Upload field '${field}': ${(error as Error).message}`, { cause: error });
  }
};

/** Default limit for the whole request: every file at its largest, plus 1mb for text fields. */
export const defaultTotalSize = (rules: readonly CompiledRule[]): number =>
  rules.reduce((total, rule) => total + rule.maxSize * rule.maxFiles, TEXT_ALLOWANCE);
