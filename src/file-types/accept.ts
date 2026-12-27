import { OCTET_STREAM } from '../constants';
import { defineFileType, isExtension, isMime } from './define';
import { PRESETS, Preset } from './presets';
import { ALL_TYPES, TYPES, hasMime } from './registry';
import type { Accept, AcceptItem, CompiledAccept, FileType } from './types';

const WILDCARD = /^[a-z]+\/\*$/;

const isPreset = (item: string): item is Preset => Object.hasOwn(PRESETS, item);

const expand = (item: AcceptItem): readonly FileType[] => {
  if (typeof item === 'object' && item !== null) return [defineFileType(item)];
  if (typeof item !== 'string') throw new TypeError(`accept: ${String(item)} is not a file type`);
  if (isPreset(item)) return PRESETS[item].map((name) => TYPES[name]);

  const label = item.toLowerCase();
  if (label === 'any' || label === '*/*') throw new TypeError("accept: to allow every file, use accept: 'any' on its own");

  if (WILDCARD.test(label)) {
    const known = ALL_TYPES.filter((type) => type.mime.startsWith(label.slice(0, -1)) && !type.optIn);
    if (known.length === 0) throw new TypeError(`accept: no known file types match '${item}'. List the exact types`);
    return known;
  }
  if (isMime(label)) {
    const known = ALL_TYPES.filter((type) => hasMime(type, label));
    return known.length > 0 ? known : [{ name: label, mime: label, extensions: [''] }];
  }
  if (isExtension(label)) {
    const known = ALL_TYPES.filter((type) => type.extensions.includes(label));
    return known.length > 0 ? known : [{ name: label, mime: OCTET_STREAM, extensions: [label] }];
  }
  const presets = Object.keys(PRESETS).join(', ');
  throw new TypeError(`accept: '${item}' is not a preset (${presets}), a MIME type, or an extension starting with a dot`);
};

export const compileAccept = (accept: Accept): CompiledAccept => {
  if (accept === 'any') return { any: true, types: ALL_TYPES };
  const items = Array.isArray(accept) ? (accept as readonly AcceptItem[]) : [accept as AcceptItem];
  if (accept === undefined || items.length === 0) {
    throw new TypeError("accept is required. List the file types to allow, or use 'any' to allow every file");
  }
  return { any: false, types: [...new Set(items.flatMap(expand))] };
};
