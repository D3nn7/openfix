import { DEFAULT_SYSTEM_PROMPT, promptSchema } from '@openfix/shared';
import { useState } from 'react';
import { usePrompt, useSettingsActions } from '../../api/hooks';
import { validate } from '../../lib/validate';
import { Panel, Button, Field, Notice, QueryBoundary, Textarea, useToast } from '../../ui';

function PromptForm({ initial }: { initial: string }) {
  const { prompt } = useSettingsActions();
  const toast = useToast();
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const checked = validate(promptSchema, { systemPrompt: text });
        if (checked.errors) return setError(checked.errors['systemPrompt'] ?? 'Invalid prompt');
        setError(null);
        prompt.mutate(checked.data, { onSuccess: () => toast.success('System prompt saved') });
      }}
    >
      <p className="text-sm text-muted-foreground">
        Applies to every fix run. The platform adds the repository, branch and tool rules on top, so
        keep this about how to work, not where.
      </p>
      <Field label="System prompt" error={error} hint={`${text.length} / 20000 characters`}>
        <Textarea
          rows={20}
          value={text}
          maxLength={20000}
          onChange={(event) => setText(event.target.value)}
        />
      </Field>
      {text !== DEFAULT_SYSTEM_PROMPT ? null : (
        <Notice tone="info">Using the default prompt.</Notice>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant="primary"
          loading={prompt.isPending}
          disabled={text === initial}
        >
          Save
        </Button>
        <Button
          disabled={text === DEFAULT_SYSTEM_PROMPT}
          onClick={() => setText(DEFAULT_SYSTEM_PROMPT)}
        >
          Reset to default
        </Button>
      </div>
    </form>
  );
}

export function PromptTab() {
  const query = usePrompt();
  return (
    <Panel title="System prompt" description="How the agents work on every run.">
      <QueryBoundary query={query}>
        {query.data ? <PromptForm initial={query.data.systemPrompt} /> : null}
      </QueryBoundary>
    </Panel>
  );
}
