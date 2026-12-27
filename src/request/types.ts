import type { CompiledRule, FileMeta, KeyFn } from '../rules/types';
import type { StorageAdapter } from '../storage/types';

export interface UploadPlan {
  readonly rules: ReadonlyMap<string, CompiledRule>;
  readonly storage: StorageAdapter;
  readonly key?: KeyFn;
  readonly maxTotalSize: number;
}

export type StoredFile = FileMeta & { size: number; key: string };

export type ReceivedFiles = ReadonlyMap<string, readonly StoredFile[]>;
