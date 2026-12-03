import { runEventRecordSchema, runSchema, type RunEventRecord } from '@openfix/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useState } from 'react';
import { keys } from '../api/hooks';

type Action = { type: 'reset' } | { type: 'add'; record: RunEventRecord };

function reducer(state: RunEventRecord[], action: Action): RunEventRecord[] {
  if (action.type === 'reset') return [];
  const last = state.at(-1);
  if (last && action.record.id <= last.id) return state;
  return [...state, action.record];
}

export function useRunStream(
  runId: string,
  enabled = true,
): { records: RunEventRecord[]; connected: boolean } {
  const client = useQueryClient();
  const [records, dispatch] = useReducer(reducer, []);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    dispatch({ type: 'reset' });
    setConnected(false);
    if (!enabled) return;
    const source = new EventSource(`/api/runs/${runId}/stream`);
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener('run', (message) => {
      const parsed = runSchema.safeParse(JSON.parse((message as MessageEvent<string>).data));
      if (parsed.success) {
        client.setQueryData(keys.run(runId), parsed.data);
        void client.invalidateQueries({ queryKey: keys.runs });
      }
    });
    source.addEventListener('event', (message) => {
      const parsed = runEventRecordSchema.safeParse(
        JSON.parse((message as MessageEvent<string>).data),
      );
      if (parsed.success) dispatch({ type: 'add', record: parsed.data });
    });
    return () => source.close();
  }, [runId, enabled, client]);

  return { records, connected };
}
