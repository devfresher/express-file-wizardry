import { DEFAULT_MAX_FILES, DEFAULT_MAX_SIZE, MAX_TEXT_BYTES } from '../constants';
import { compileAccept } from '../file-types/accept';
import { assertBoolean, assertOptionalFunction, assertOptions } from '../utils/options';
import { parseSize } from '../utils/size';
import type { ArrayRule, CompiledRule, FileRule } from './types';

const FILE_OPTIONS = ['accept', 'maxSize', 'optional', 'allowEmpty', 'key'];
const ARRAY_OPTIONS = [...FILE_OPTIONS, 'maxFiles'];

export const compileRule = (field: string, rule: FileRule | ArrayRule, multiple: boolean): CompiledRule => {
  if (typeof field !== 'string' || field === '') throw new TypeError('A field name is required');
  try {
    if (typeof rule !== 'object' || rule === null) throw new TypeError('a rule object with accept is required');
    assertOptions(rule, multiple ? ARRAY_OPTIONS : FILE_OPTIONS, 'rule');

    const { accept, maxSize = DEFAULT_MAX_SIZE, optional = false, allowEmpty = false, key } = rule;
    const { maxFiles = DEFAULT_MAX_FILES } = rule as ArrayRule;
    assertBoolean(optional, 'optional');
    assertBoolean(allowEmpty, 'allowEmpty');
    assertOptionalFunction(key, 'key');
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

export const defaultTotalSize = (rules: readonly CompiledRule[]): number =>
  rules.reduce((total, rule) => total + rule.maxSize * rule.maxFiles, MAX_TEXT_BYTES);
