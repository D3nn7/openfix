import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuthActions, useMe, useSetupStatus } from '../api/hooks';
import { CenterMessage } from '../layout/Guards';
import { Banner } from '../layout/Banner';
import { Panel, Button, Field, Input, Loading, Notice } from '../ui';

export function LoginPage() {
  const setup = useSetupStatus();
  const me = useMe();
  const { login } = useAuthActions();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (setup.isPending || me.isPending)
    return (
      <CenterMessage>
        <Loading />
      </CenterMessage>
    );
  if (setup.data && !setup.data.hasAdmin) return <Navigate to="/setup" replace />;
  if (me.data) return <Navigate to="/dashboard" replace />;

  const from = (location.state as { from?: string } | null)?.from ?? '/dashboard';

  return (
    <CenterMessage>
      <Banner />
      <Panel title="Sign in" tone="accent">
        <form
          className="grid grid-cols-1 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            login.mutate(
              { email, password },
              {
                onSuccess: () => navigate(from, { replace: true }),
                onError: (failure) => setError(failure.message),
              },
            );
          }}
        >
          <Field label="Email">
            <Input
              type="email"
              value={email}
              autoComplete="username"
              autoFocus
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Button
            type="submit"
            variant="primary"
            className="w-full"
            loading={login.isPending}
            disabled={!email || !password}
          >
            Log in
          </Button>
        </form>
      </Panel>
    </CenterMessage>
  );
}
