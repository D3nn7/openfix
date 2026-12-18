import type { Run } from '@openfix/shared';
import { File, Folder } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { useRunFile, useRunFiles } from '../../api/hooks';
import { formatBytes, joinPath, parentPath } from '../../lib/format';
import { EmptyState, ErrorState, Loading } from '../../ui';

const ROW =
  'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none';
const ROOT = '/workspace';

/** Browse the sandbox workspace. Only available while the sandbox exists. */
export function FilesView({ run }: { run: Run }) {
  const [path, setPath] = useState(ROOT);
  const [file, setFile] = useState<string | null>(null);
  const files = useRunFiles(run.id, path, true);
  const content = useRunFile(run.id, file);

  return (
    <div className="grid gap-3">
      <div className="max-h-64 overflow-y-auto rounded-lg border bg-card p-2">
        <div className="truncate px-2 pb-2 font-mono text-xs text-muted-foreground" title={path}>
          {path}
        </div>
        {path !== ROOT ? (
          <button
            type="button"
            className={ROW}
            onClick={() => {
              setPath(parentPath(path));
              setFile(null);
            }}
          >
            <Folder className="size-4 shrink-0 text-brand" /> ..
          </button>
        ) : null}
        {files.isPending ? <Loading /> : null}
        {files.isError ? <ErrorState error={files.error} /> : null}
        {(files.data ?? []).map((entry) => (
          <button
            type="button"
            key={entry.name}
            className={cn(ROW, joinPath(path, entry.name) === file && 'bg-accent')}
            onClick={() => {
              const next = joinPath(path, entry.name);
              if (entry.type === 'dir') {
                setPath(next);
                setFile(null);
              } else setFile(next);
            }}
          >
            {entry.type === 'dir' ? (
              <Folder className="size-4 shrink-0 text-brand" />
            ) : (
              <File className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate">{entry.name}</span>
            {entry.type === 'file' ? (
              <span className="text-xs text-muted-foreground">{formatBytes(entry.size)}</span>
            ) : null}
          </button>
        ))}
      </div>
      <div className="min-w-0">
        {!file ? (
          <p className="px-1 text-sm text-muted-foreground">Select a file to view it.</p>
        ) : null}
        {file && content.isPending ? <Loading /> : null}
        {file && content.isError ? <ErrorState error={content.error} /> : null}
        {file && content.data ? (
          <div className="grid grid-cols-1 gap-2">
            <div className="truncate font-mono text-xs text-muted-foreground">{file}</div>
            {content.data.binary ? (
              <EmptyState>Binary file.</EmptyState>
            ) : (
              <pre
                className="max-h-[60vh] overflow-auto rounded-lg border bg-card p-3 font-mono text-xs leading-relaxed focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                tabIndex={0}
              >
                {content.data.content}
                {content.data.truncated ? '\n[truncated]' : ''}
              </pre>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
