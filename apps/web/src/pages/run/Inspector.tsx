import type { Run, RunEventRecord } from '@openfix/shared';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ChangesView } from './ChangesView';
import { FilesView } from './FilesView';
import { LogsView } from './LogsView';
import { EmptyState } from '../../ui';

export type InspectorTab = 'changes' | 'files' | 'logs';

interface InspectorProps {
  run: Run;
  records: RunEventRecord[];
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  changed: number;
  /** Only the inline panel can grow; the sheet already fills the screen. */
  expanded?: { value: boolean; toggle: () => void };
}

/** Everything about the work itself: what changed, the workspace and the raw agent logs. */
export function Inspector({ run, records, tab, onTabChange, changed, expanded }: InspectorProps) {
  const sandbox = run.sandbox.state === 'active';
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => onTabChange(next as InspectorTab)}
      className="h-full min-h-0 gap-0"
    >
      <div className="flex items-center justify-between gap-2 border-b px-3">
        <TabsList variant="line" className="h-11">
          <TabsTrigger value="changes" className="px-3">
            Changes
            {changed > 0 ? (
              <Badge variant="secondary" className="px-1.5 tabular-nums">
                {changed}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="files" className="px-3">
            Files
          </TabsTrigger>
          <TabsTrigger value="logs" className="px-3">
            Logs
          </TabsTrigger>
        </TabsList>
        {expanded ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={expanded.value ? 'Make the panel narrower' : 'Make the panel wider'}
                onClick={expanded.toggle}
              >
                {expanded.value ? <Minimize2 /> : <Maximize2 />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{expanded.value ? 'Narrower' : 'Wider'}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      <TabsContent value="changes" className="min-h-0 flex-1 overflow-y-auto p-3">
        <ChangesView run={run} />
      </TabsContent>
      <TabsContent value="files" className="min-h-0 flex-1 overflow-y-auto p-3">
        {sandbox ? <FilesView run={run} /> : <EmptyState>The sandbox was removed.</EmptyState>}
      </TabsContent>
      <TabsContent value="logs" className="min-h-0 flex-1 p-3">
        <LogsView records={records} />
      </TabsContent>
    </Tabs>
  );
}
