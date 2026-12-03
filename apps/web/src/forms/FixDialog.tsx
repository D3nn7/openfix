import type { Finding } from '@openfix/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRunActions } from '../api/hooks';
import { Button, Dialog, Field, SeverityBadge, Textarea } from '../ui';

export function FixDialog({ findings, onClose }: { findings: Finding[]; onClose: () => void }) {
  const { create } = useRunActions();
  const navigate = useNavigate();
  const [instructions, setInstructions] = useState('');
  const resourceName = findings[0]?.resourceName ?? '';

  return (
    <Dialog title="Start a fix run" onClose={onClose}>
      <form
        className="grid grid-cols-1 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(
            {
              findingIds: findings.map((finding) => finding.id),
              ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
            },
            { onSuccess: (run) => navigate(`/runs/${run.id}`) },
          );
        }}
      >
        <p className="text-sm">
          <span className="text-muted-foreground">Application:</span> {resourceName}
        </p>
        <ul className="grid gap-2 text-sm">
          {findings.map((finding) => (
            <li key={finding.id} className="flex items-center gap-2">
              <SeverityBadge severity={finding.severity} /> {finding.title}
            </li>
          ))}
        </ul>
        <Field
          label="Extra instructions (optional)"
          hint="Added to the task. The general system prompt is managed in Settings."
        >
          <Textarea
            value={instructions}
            maxLength={4000}
            rows={4}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Start fix
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
