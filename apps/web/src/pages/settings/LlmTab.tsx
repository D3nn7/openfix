import { LlmForm } from '../../forms/LlmForm';
import { useLlm } from '../../api/hooks';
import { Panel, QueryBoundary } from '../../ui';

export function LlmTab() {
  const query = useLlm();
  return (
    <Panel title="AI model" description="The model that powers the coordinator and the worker.">
      <QueryBoundary query={query}>
        {query.data ? <LlmForm key={String(query.data.hasApiKey)} initial={query.data} /> : null}
      </QueryBoundary>
    </Panel>
  );
}
