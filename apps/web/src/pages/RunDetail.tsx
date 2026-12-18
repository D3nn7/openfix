import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { useRun, useRunDiff } from '../api/hooks';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useRunStream } from '../lib/useRunStream';
import { QueryBoundary } from '../ui';
import { ChatView } from './run/ChatView';
import { Inspector, type InspectorTab } from './run/Inspector';
import { RunHeader } from './run/RunHeader';
import type { Run, RunEventRecord } from '@openfix/shared';

/** Wide enough to show the chat and the panel side by side next to the sidebar. */
const SIDE_BY_SIDE = '(min-width: 1280px)';

function RunBody({
  run,
  records,
  connected,
}: {
  run: Run;
  records: RunEventRecord[];
  connected: boolean;
}) {
  const sideBySide = useMediaQuery(SIDE_BY_SIDE);
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const [tab, setTab] = useState<InspectorTab>('changes');
  const diff = useRunDiff(run.id, { enabled: run.sandbox.state === 'active' });
  const changed = diff.data?.files.length ?? 0;

  const open = sideBySide ? panelOpen : sheetOpen;
  const setOpen = (next: boolean): void => (sideBySide ? setPanelOpen(next) : setSheetOpen(next));
  const review = (): void => {
    setTab('changes');
    setOpen(true);
  };

  const inspector = (
    <Inspector
      run={run}
      records={records}
      tab={tab}
      onTabChange={setTab}
      changed={changed}
      {...(sideBySide
        ? { expanded: { value: wide, toggle: () => setWide((value) => !value) } }
        : {})}
    />
  );

  return (
    <>
      <RunHeader
        run={run}
        live={connected}
        panelOpen={open}
        onTogglePanel={() => setOpen(!open)}
        changed={changed}
      />
      <div className="flex min-h-0 flex-1">
        <ChatView run={run} records={records} onReview={review} />
        {sideBySide && panelOpen ? (
          <aside
            aria-label="Run details"
            className={cn(
              'flex min-h-0 shrink-0 flex-col border-l bg-background',
              wide ? 'w-[min(60%,60rem)]' : 'w-[26rem] 2xl:w-[32rem]',
            )}
          >
            {inspector}
          </aside>
        ) : null}
      </div>
      {!sideBySide ? (
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-2xl">
            <SheetTitle className="sr-only">Run details</SheetTitle>
            <SheetDescription className="sr-only">
              Changes, files and logs of this run
            </SheetDescription>
            <div className="min-h-0 flex-1 pt-0">{inspector}</div>
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  );
}

export function RunDetailPage() {
  const { id = '' } = useParams();
  const run = useRun(id);
  const { records, connected } = useRunStream(id, run.isSuccess);

  return (
    <QueryBoundary query={run}>
      {run.data ? <RunBody run={run.data} records={records} connected={connected} /> : null}
    </QueryBoundary>
  );
}
