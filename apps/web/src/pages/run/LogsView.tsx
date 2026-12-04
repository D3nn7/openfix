import type { AgentName } from '@openfix/shared';
import { useMemo, useState } from 'react';
import { buildActivity, itemsOfAgent } from '../../lib/activity';
import { Segmented } from '../../ui';
import { LogView } from './LogView';
import type { RunEventRecord } from '@openfix/shared';

/** The raw terminal-like log, for people who want to see every tool call. */
export function LogsView({ records }: { records: RunEventRecord[] }) {
  const [agent, setAgent] = useState<AgentName>('coordinator');
  const activity = useMemo(() => buildActivity(records), [records]);
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Segmented
        label="Agent"
        value={agent}
        onChange={setAgent}
        items={[
          { id: 'coordinator', label: 'Coordinator' },
          { id: 'worker', label: 'Worker' },
        ]}
      />
      <LogView agent={agent} items={itemsOfAgent(activity, agent)} />
    </div>
  );
}
