import { passwordSchema } from '@openfix/shared';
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
import { Box, Button, Field, Input, Loading, Notice, QueryBoundary } from '../ui';

const STEPS = [
  { id: 'source', label: 'Source' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'llm', label: 'LLM' },
  { id: 'github', label: 'GitHub' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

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
    <Box title="Create the admin account" tone="accent">
      <form
        className="stack-sm"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="dim">This is the only account. It protects everything OpenFix can access.</p>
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
        <div>
          <Button
            type="submit"
            variant="primary"
            loading={setupAdmin.isPending}
            disabled={!email || !password}
          >
            Create account
          </Button>
        </div>
      </form>
    </Box>
  );
}

function SourceStep({ next }: { next: () => void }) {
  const sources = useSources();
  return (
    <Box title="Connect Coolify" tone="accent">
      <div className="stack-sm">
        <p className="dim">
          OpenFix reads deployments, health and vulnerabilities through the Coolify API. At least
          one source is required. More sources (SonarCloud, SonarQube) will follow.
        </p>
        {(sources.data ?? []).map((source) => (
          <div key={source.id}>
            <span className="ok">✓</span> {source.name}{' '}
            <span className="faint">{source.baseUrl}</span>
          </div>
        ))}
        <SourceForm onCreated={next} />
        {(sources.data?.length ?? 0) > 0 ? (
          <div>
            <Button onClick={next}>Continue</Button>
          </div>
        ) : null}
      </div>
    </Box>
  );
}

function NotificationStep({ next }: { next: () => void }) {
  const targets = useTargets();
  return (
    <Box title="Notifications" tone="accent">
      <div className="stack-sm">
        <p className="dim">
          Alerts are delivered through the bundled Apprise service. Any Apprise URL works (Discord,
          Slack, Telegram, email, …).
        </p>
        {(targets.data ?? []).map((target) => (
          <div key={target.id}>
            <span className="ok">✓</span> {target.name}{' '}
            <span className="faint">{target.urlPreviews.join(', ')}</span>
          </div>
        ))}
        <TargetForm onDone={next} />
        <div>
          <Button onClick={next}>
            {(targets.data?.length ?? 0) > 0 ? 'Continue' : 'Skip for now'}
          </Button>
        </div>
      </div>
    </Box>
  );
}

function LlmStep({ next }: { next: () => void }) {
  const llm = useLlm();
  return (
    <Box title="LLM for fixes" tone="accent">
      <QueryBoundary query={llm}>
        {llm.data ? (
          <div className="stack-sm">
            <p className="dim">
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
    </Box>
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
  if (setup.data.completed && me.data) return <Navigate to="/dashboard" replace />;

  const status = setup.data.steps;
  const finish = (): void =>
    completeSetup.mutate(undefined, { onSuccess: () => navigate('/dashboard', { replace: true }) });
  const advance = (from: StepId): void => {
    const index = STEPS.findIndex((entry) => entry.id === from);
    setStep(STEPS[index + 1]?.id ?? 'done');
  };

  return (
    <CenterMessage>
      <Banner tagline="Let's get you set up" />
      {me.data ? (
        <div className="steps" aria-label="Setup progress">
          {STEPS.map((entry) => {
            const complete = status[entry.id];
            const className = step === entry.id ? 'current' : complete ? 'done' : '';
            return (
              <span key={entry.id} className={className}>
                {complete ? '✓' : step === entry.id ? '▸' : '○'} {entry.label}
              </span>
            );
          })}
        </div>
      ) : null}
      {!me.data ? <AdminStep /> : null}
      {me.data && step === 'source' ? <SourceStep next={() => advance('source')} /> : null}
      {me.data && step === 'notifications' ? (
        <NotificationStep next={() => advance('notifications')} />
      ) : null}
      {me.data && step === 'llm' ? <LlmStep next={() => advance('llm')} /> : null}
      {me.data && step === 'github' ? (
        <div className="stack-sm">
          <GithubPanel />
          <div>
            <Button onClick={() => advance('github')}>
              {status.github ? 'Continue' : 'Skip for now'}
            </Button>
          </div>
        </div>
      ) : null}
      {me.data && step === 'done' ? (
        <Box title="All set" tone="accent">
          <div className="stack-sm">
            {STEPS.map((entry) => (
              <div key={entry.id}>
                {status[entry.id] ? (
                  <span className="ok">✓</span>
                ) : (
                  <span className="faint">○</span>
                )}{' '}
                {entry.label}{' '}
                {status[entry.id] ? null : (
                  <span className="faint">– configure later in Settings</span>
                )}
              </div>
            ))}
            <p className="dim">Auto-fix is off. You start fixes manually from the findings.</p>
            <div>
              <Button variant="primary" loading={completeSetup.isPending} onClick={finish}>
                Open dashboard
              </Button>
            </div>
          </div>
        </Box>
      ) : null}
      {me.data && step !== 'done' && status.source ? (
        <div>
          <button className="linkish" onClick={finish}>
            Skip setup and configure later
          </button>
        </div>
      ) : null}
    </CenterMessage>
  );
}
