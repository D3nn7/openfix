import type { Readable } from 'node:stream';

export interface SandboxSpec {
  name: string;
  image: string;
  network: string;
  memoryMb: number;
  cpus: number;
  labels: Record<string, string>;
}

export interface ExecOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs: number;
  maxOutputBytes?: number;
  stdin?: string | Buffer;
}

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stdoutBuffer: Buffer;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
}

export type SandboxState = 'running' | 'stopped' | 'missing';

export interface SandboxRuntime {
  ensureReady(image: string, network: string): Promise<void>;
  create(spec: SandboxSpec): Promise<void>;
  exec(name: string, command: string[], options: ExecOptions): Promise<ExecResult>;
  putArchive(name: string, destination: string, archive: Readable | Buffer): Promise<void>;
  /** Streams the contents of a directory as a tar archive (entries relative to the directory). */
  readArchive(name: string, directory: string): Promise<Readable>;
  readFile(name: string, path: string, maxBytes: number): Promise<Buffer | null>;
  writeFile(name: string, path: string, content: Buffer, mode?: number): Promise<void>;
  state(name: string): Promise<SandboxState>;
  remove(name: string): Promise<void>;
  listByLabel(label: string): Promise<string[]>;
  ping(): Promise<boolean>;
}

export const WORKSPACE = '/workspace';
export const DEFAULT_MAX_OUTPUT = 1024 * 1024;
