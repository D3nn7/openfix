import { MAX_FINDINGS_PER_RUN, type BulkRunResult, type Finding } from '@openfix/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { useRunActions } from '../api/hooks';
import { Button, Dialog, Field, Notice, SeverityBadge, Textarea, useToast } from '../ui';

interface Group {
  resourceId: string;
  name: string;
  findings: Finding[];
}

function groupByApplication(findings: Finding[]): Group[] {
  const groups = new Map<string, Group>();
  for (const finding of findings) {
    const group = groups.get(finding.resourceId) ?? {
      resourceId: finding.resourceId,
      name: finding.resourceName,
      findings: [],
    };
    group.findings.push(finding);
    groups.set(finding.resourceId, group);
  }
  return [...groups.values()];
}

function summarize(result: BulkRunResult): string {
  const started = `Started ${result.runs.length} fix run${result.runs.length === 1 ? '' : 's'}`;
  const skipped =
    result.skipped.length > 0
      ? `, skipped ${result.skipped.map((entry) => entry.resourceName).join(', ')}`
      : '';
  return `${started}${skipped}.`;
}

export function FixDialog({ findings, onClose }: { findings: Finding[]; onClose: () => void }) {
  const { createMany } = useRunActions();
  const navigate = useNavigate();
  const toast = useToast();
  const [instructions, setInstructions] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const groups = groupByApplication(findings);
  const multiple = groups.length > 1;

  const submit = (): void => {
    setProblem(null);
    createMany.mutate(
      {
        findingIds: findings.map((finding) => finding.id),
        ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
      },
      {
        onSuccess: (result) => {
          const [first] = result.runs;
          if (!first) {
            setProblem(
              result.skipped.map((entry) => `${entry.resourceName}: ${entry.reason}`).join(' · '),
            );
            return;
          }
          if (result.skipped.length > 0 || result.deferred > 0) toast.success(summarize(result));
          onClose();
          navigate(result.runs.length === 1 ? `/runs/${first.id}` : '/runs');
        },
        onError: (error) => setProblem(errorMessage(error)),
      },
    );
  };

  return (
    <Dialog
      title={multiple ? `Start ${groups.length} fix runs` : 'Start a fix run'}
      onClose={onClose}
    >
      <form
        className="grid grid-cols-1 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {multiple ? (
          <p className="text-sm text-muted-foreground">
            One run and one pull request per application.
          </p>
        ) : null}
        <div className="grid max-h-[40vh] gap-4 overflow-y-auto pr-1">
          {groups.map((group) => (
            <section key={group.resourceId} className="grid gap-2">
              <h3 className="text-sm font-medium">
                {group.name}
                <span className="ml-2 font-normal text-muted-foreground">
                  {group.findings.length} finding{group.findings.length === 1 ? '' : 's'}
                </span>
              </h3>
              <ul className="grid gap-1.5 text-sm">
                {group.findings.map((finding) => (
                  <li key={finding.id} className="flex items-center gap-2">
                    <SeverityBadge severity={finding.severity} />
                    <span className="min-w-0 break-words">{finding.title}</span>
                  </li>
                ))}
              </ul>
              {group.findings.length > MAX_FINDINGS_PER_RUN ? (
                <p className="text-xs text-muted-foreground">
                  A run covers up to {MAX_FINDINGS_PER_RUN} findings, most severe first. The rest
                  stays open for the next run.
                </p>
              ) : null}
            </section>
          ))}
        </div>
        <Field
          label="Extra instructions (optional)"
          hint="Added to every task. The general system prompt is managed in Settings."
        >
          <Textarea
            value={instructions}
            maxLength={4000}
            rows={3}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </Field>
        {problem ? <Notice tone="error">{problem}</Notice> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={createMany.isPending}>
            {multiple ? `Start ${groups.length} fixes` : 'Start fix'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
