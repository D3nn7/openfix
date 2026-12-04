import { passwordSchema } from '@openfix/shared';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  useAuthActions,
  useLlm,
  useMe,
  useSetupStatus,
  useSources,
  useTargets,
} from '../api/hooks';
import { LlmForm } from '../forms/LlmForm';
import { GithubPanel } from '../forms/GithubPanel';
import { SourceForm } from '../forms/SourceForm';
import { TargetForm } from '../forms/TargetForm';
import { Banner } from '../layout/Banner';
import { CenterMessage } from '../layout/Guards';
import { validate } from '../lib/validate';
import { Button, Field, Input, Loading, Notice, Panel, QueryBoundary, linkClass } from '../ui';
import { cn } from '@/lib/utils';

const STEPS = [
  { id: 'source', label: 'Source' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'llm', label: 'AI model' },
  { id: 'github', label: 'GitHub' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

function Connected({ name, detail }: { name: string; detail: string }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
      <span className="font-medium">{name}</span>
      <span className="min-w-0 truncate text-muted-foreground">{detail}</span>
    </div>
  );
}

function AdminStep() {
  const { setupAdmin } = useAuthActions();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = (): void => {
    const checked = validate(passwordSchema, password);
    if (checked.errors) return setError(checked.errors['_'] ?? 'Invalid password');
    if (password !== confirm) return setError('Passwords do not match');
    setError(null);
    setupAdmin.mutate({ email, password }, { onError: (failure) => setError(failure.message) });
  };

  return (
    <Panel title="Create the admin account" tone="accent">
      <form
        className="grid grid-cols-1 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="text-sm text-muted-foreground">
          This is the only account. It protects everything OpenFix can access.
        </p>
        <Field label="Email">
          <Input
            type="email"
            value={email}
            autoFocus
            autoComplete="username"
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label="Password" hint="At least 12 characters.">
          <Input
            type="password"
            value={password}
            autoComplete="new-password"
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Field label="Repeat password">
          <Input
            type="password"
            value={confirm}
            autoComplete="new-password"
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button
          type="submit"
          variant="primary"
          className="w-full"
          loading={setupAdmin.isPending}
          disabled={!email || !password}
        >
          Create account
        </Button>
      </form>
    </Panel>
  );
}

function SourceStep({ next }: { next: () => void }) {
  const sources = useSources();
  return (
    <Panel title="Connect Coolify" tone="accent">
      <div className="grid grid-cols-1 gap-4">
        <p className="text-sm text-muted-foreground">
          OpenFix reads deployments, health and vulnerabilities through the Coolify API. At least
          one source is required. More sources (SonarCloud, SonarQube) will follow.
        </p>
        {(sources.data ?? []).map((source) => (
          <Connected key={source.id} name={source.name} detail={source.baseUrl} />
        ))}
        <SourceForm onCreated={next} />
        {(sources.data?.length ?? 0) > 0 ? (
          <div>
            <Button variant="primary" onClick={next}>
              Continue
            </Button>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function NotificationStep({ next }: { next: () => void }) {
  const targets = useTargets();
  return (
    <Panel title="Notifications" tone="accent">
      <div className="grid grid-cols-1 gap-4">
        <p className="text-sm text-muted-foreground">
          Alerts are delivered through the bundled Apprise service. Any Apprise URL works (Discord,
          Slack, Telegram, email, …).
        </p>
        {(targets.data ?? []).map((target) => (
          <Connected key={target.id} name={target.name} detail={target.urlPreviews.join(', ')} />
        ))}
        <TargetForm onDone={next} />
        <div>
          <Button onClick={next}>
            {(targets.data?.length ?? 0) > 0 ? 'Continue' : 'Skip for now'}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function LlmStep({ next }: { next: () => void }) {
  const llm = useLlm();
  return (
    <Panel title="LLM for fixes" tone="accent">
      <QueryBoundary query={llm}>
        {llm.data ? (
          <div className="grid grid-cols-1 gap-4">
            <p className="text-sm text-muted-foreground">
              The model that writes the fixes inside the sandbox. Auto-fix is off by default, so
              nothing runs without you.
            </p>
            <LlmForm initial={llm.data} onSaved={next} />
            <div>
              <Button onClick={next}>{llm.data.hasApiKey ? 'Continue' : 'Skip for now'}</Button>
            </div>
          </div>
        ) : null}
      </QueryBoundary>
    </Panel>
  );
}

export function SetupPage() {
  const setup = useSetupStatus();
  const me = useMe();
  const { completeSetup } = useAuthActions();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [step, setStep] = useState<StepId | 'done'>(params.get('github') ? 'github' : 'source');

  if (setup.isPending || me.isPending)
    return (
      <CenterMessage>
        <Loading />
      </CenterMessage>
    );
  if (setup.isError)
    return (
      <CenterMessage>
        <Notice tone="error">Cannot load the setup status.</Notice>
      </CenterMessage>
    );
  if (setup.data.hasAdmin && !me.data) return <Navigate to="/login" replace />;
  if (setup.data.completed && me.data) return <Navigate to="/overview" replace />;

  const status = setup.data.steps;
  const finish = (): void =>
    completeSetup.mutate(undefined, { onSuccess: () => navigate('/overview', { replace: true }) });
  const advance = (from: StepId): void => {
    const index = STEPS.findIndex((entry) => entry.id === from);
    setStep(STEPS[index + 1]?.id ?? 'done');
  };

  return (
    <CenterMessage wide>
      <Banner tagline="Let's get you set up" />
      {me.data ? (
        <ol
          aria-label="Setup progress"
          className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm"
        >
          {STEPS.map((entry, index) => {
            const complete = status[entry.id];
            const current = step === entry.id;
            return (
              <li
                key={entry.id}
                aria-current={current ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-2 text-muted-foreground',
                  current && 'font-medium text-foreground',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'grid size-5 place-items-center rounded-sm border text-[11px]',
                    complete && 'border-success bg-success/10 text-success',
                    current && !complete && 'border-brand bg-brand/10 text-brand',
                  )}
                >
                  {complete ? <Check className="size-3" /> : index + 1}
                </span>
                {entry.label}
              </li>
            );
          })}
        </ol>
      ) : null}
      {!me.data ? <AdminStep /> : null}
      {me.data && step === 'source' ? <SourceStep next={() => advance('source')} /> : null}
      {me.data && step === 'notifications' ? (
        <NotificationStep next={() => advance('notifications')} />
      ) : null}
      {me.data && step === 'llm' ? <LlmStep next={() => advance('llm')} /> : null}
      {me.data && step === 'github' ? (
        <div className="grid grid-cols-1 gap-4">
          <GithubPanel />
          <div>
            <Button onClick={() => advance('github')}>
              {status.github ? 'Continue' : 'Skip for now'}
            </Button>
          </div>
        </div>
      ) : null}
      {me.data && step === 'done' ? (
        <Panel title="All set" tone="accent">
          <div className="grid grid-cols-1 gap-4">
            <ul className="grid gap-2 text-sm">
              {STEPS.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2">
                  {status[entry.id] ? (
                    <Check className="size-4 text-success" aria-hidden="true" />
                  ) : (
                    <span aria-hidden="true" className="w-4 text-center text-muted-foreground">
                      ○
                    </span>
                  )}
                  {entry.label}
                  {status[entry.id] ? null : (
                    <span className="text-muted-foreground">– configure later in Settings</span>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">
              Auto-fix is off. You start fixes manually from the findings.
            </p>
            <div>
              <Button variant="primary" loading={completeSetup.isPending} onClick={finish}>
                Open overview
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}
      {me.data && step !== 'done' && status.source ? (
        <div>
          <button type="button" className={`${linkClass} text-sm`} onClick={finish}>
            Skip setup and configure later
          </button>
        </div>
      ) : null}
    </CenterMessage>
  );
}
