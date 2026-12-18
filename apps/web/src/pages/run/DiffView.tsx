import {
  ChevronDown,
  ChevronRight,
  FileMinus2,
  FilePlus2,
  FileText,
  MoveRight,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { parseDiff, type DiffFile, type DiffLine } from '../../lib/diff';

const LINE: Record<DiffLine['kind'], { row: string; sign: string; marker: string }> = {
  add: { row: 'bg-success/10', sign: '+', marker: 'text-success' },
  del: { row: 'bg-destructive/10', sign: '-', marker: 'text-destructive' },
  ctx: { row: '', sign: ' ', marker: 'text-transparent' },
  note: { row: '', sign: ' ', marker: 'text-transparent' },
};

const STATUS_ICON = {
  added: FilePlus2,
  deleted: FileMinus2,
  renamed: MoveRight,
  modified: FileText,
} as const;

/** More lines than this start collapsed, so one huge file does not push the others away. */
const AUTO_COLLAPSE_LINES = 400;

function lineCount(file: DiffFile): number {
  return file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
}

export function Counts({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums">
      <span className="text-success">+{additions}</span>
      <span className="text-destructive">-{deletions}</span>
    </span>
  );
}

function FileBody({ file }: { file: DiffFile }) {
  if (file.binary) {
    return <p className="px-4 py-3 text-sm text-muted-foreground">Binary file, no preview.</p>;
  }
  if (file.hunks.length === 0) {
    return (
      <p className="px-4 py-3 text-sm text-muted-foreground">
        {file.status === 'renamed' ? 'Renamed without changes.' : 'No content changes.'}
      </p>
    );
  }
  return (
    <div
      className="overflow-x-auto py-1 font-mono text-xs leading-relaxed focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      role="region"
      aria-label={`Changes in ${file.path}`}
      tabIndex={0}
    >
      <table className="w-full min-w-max border-collapse">
        <tbody>
          {file.hunks.map((hunk, hunkIndex) => (
            <HunkRows
              key={hunkIndex}
              first={hunkIndex === 0}
              context={hunk.context}
              lines={hunk.lines}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HunkRows({
  first,
  context,
  lines,
}: {
  first: boolean;
  context: string;
  lines: DiffLine[];
}) {
  const start = lines.find((line) => line.newNo !== null || line.oldNo !== null);
  const showHeader = context !== '' || !first;
  return (
    <>
      {showHeader ? (
        <tr className="bg-muted/60 text-muted-foreground">
          <td colSpan={4} className="px-4 py-1 select-none">
            {context ? context : `Line ${start?.newNo ?? start?.oldNo ?? 1}`}
          </td>
        </tr>
      ) : null}
      {lines.map((line, index) => {
        const style = LINE[line.kind];
        return (
          <tr key={index} className={style.row}>
            <td className="w-12 min-w-12 px-2 text-right text-muted-foreground/80 tabular-nums select-none">
              {line.oldNo ?? ''}
            </td>
            <td className="w-12 min-w-12 px-2 text-right text-muted-foreground/80 tabular-nums select-none">
              {line.newNo ?? ''}
            </td>
            <td className={cn('w-4 text-center select-none', style.marker)} aria-hidden="true">
              {style.sign}
            </td>
            <td
              className={cn(
                'pr-4 pl-1 whitespace-pre',
                line.kind === 'note' && 'text-muted-foreground italic',
              )}
            >
              {line.text || ' '}
            </td>
          </tr>
        );
      })}
    </>
  );
}

function DiffFileCard({ file }: { file: DiffFile }) {
  const [open, setOpen] = useState(lineCount(file) <= AUTO_COLLAPSE_LINES);
  const Icon = STATUS_ICON[file.status];
  const slash = file.path.lastIndexOf('/');
  const folder = slash === -1 ? '' : file.path.slice(0, slash + 1);
  const name = slash === -1 ? file.path : file.path.slice(slash + 1);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="overflow-hidden rounded-lg border bg-card"
    >
      <CollapsibleTrigger className="flex w-full min-w-0 items-center gap-2 px-4 py-2.5 text-left outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
        {open ? (
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        )}
        <Icon
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0',
            file.status === 'added' && 'text-success',
            file.status === 'deleted' && 'text-destructive',
            (file.status === 'modified' || file.status === 'renamed') && 'text-muted-foreground',
          )}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-sm" title={file.path}>
          <span className="text-muted-foreground">{folder}</span>
          <span className="font-medium">{name}</span>
          {file.oldPath ? (
            <span className="text-muted-foreground"> (was {file.oldPath})</span>
          ) : null}
        </span>
        {file.status === 'added' || file.status === 'deleted' ? (
          <Badge variant="outline" className="text-muted-foreground">
            {file.status === 'added' ? 'New' : 'Deleted'}
          </Badge>
        ) : null}
        <Counts additions={file.additions} deletions={file.deletions} />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t">
        <FileBody file={file} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One collapsible card per changed file, without git's header lines. */
export function DiffView({ patch }: { patch: string }) {
  const files = useMemo(() => parseDiff(patch), [patch]);
  if (files.length === 0) return null;
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return (
    <div className="grid gap-3">
      <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
        <span>
          {files.length} file{files.length === 1 ? '' : 's'} changed
        </span>
        <Counts additions={additions} deletions={deletions} />
      </p>
      {files.map((file) => (
        <DiffFileCard key={`${file.oldPath ?? ''}>${file.path}`} file={file} />
      ))}
    </div>
  );
}
