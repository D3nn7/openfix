import type { RunStatus } from '@openfix/shared';
import type { DotTone } from '../ui';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'unknown';
  const diff = now - then;
  const future = diff < 0;
  const abs = Math.abs(diff);
  if (abs < 45_000) return future ? 'in a moment' : 'just now';
  const value =
    abs < HOUR
      ? `${Math.round(abs / MINUTE)}m`
      : abs < DAY
        ? `${Math.round(abs / HOUR)}h`
        : `${Math.round(abs / DAY)}d`;
  return future ? `in ${value}` : `${value} ago`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '–';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function formatCompact(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;
  return `${(value / 1_000_000).toFixed(1)}M`;
}

export const RUN_STATUS_META: Record<RunStatus, { label: string; tone: DotTone }> = {
  queued: { label: 'queued', tone: 'idle' },
  provisioning: { label: 'provisioning', tone: 'busy' },
  running: { label: 'running', tone: 'busy' },
  finalizing: { label: 'finalizing', tone: 'busy' },
  awaiting_approval: { label: 'awaiting approval', tone: 'warn' },
  waiting: { label: 'waiting for you', tone: 'warn' },
  completed: { label: 'completed', tone: 'ok' },
  failed: { label: 'failed', tone: 'error' },
  cancelled: { label: 'cancelled', tone: 'idle' },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

export function joinPath(base: string, name: string): string {
  return `${base.replace(/\/+$/, '')}/${name}`;
}

export function parentPath(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const index = trimmed.lastIndexOf('/');
  return index <= 0 ? '/' : trimmed.slice(0, index);
}
