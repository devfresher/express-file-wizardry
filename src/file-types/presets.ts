import type { TypeName } from './registry';

export const PRESETS = {
  image: ['jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'tiff'],
  video: ['mp4', 'mov', 'webm', 'mkv', 'avi', 'ogv', '3gp', 'mpeg'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'weba', 'aac', 'flac', 'aiff'],
  document: ['pdf', 'docx', 'pptx', 'odt', 'odp', 'rtf', 'txt'],
  spreadsheet: ['xlsx', 'ods'],
  archive: ['zip', 'gzip', 'tar', '7z', 'rar', 'bzip2', 'xz'],
  csv: ['csv'],
  pdf: ['pdf'],
} satisfies Record<string, readonly TypeName[]>;

export type Preset = keyof typeof PRESETS;
