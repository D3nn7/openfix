import { LlmForm } from '../../forms/LlmForm';
import { useLlm } from '../../api/hooks';
import { Box, QueryBoundary } from '../../ui';

export function LlmTab() {
  const query = useLlm();
  return (
    <Box title="LLM">
      <QueryBoundary query={query}>
        {query.data ? <LlmForm key={String(query.data.hasApiKey)} initial={query.data} /> : null}
      </QueryBoundary>
    </Box>
  );
}
