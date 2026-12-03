import { passwordSchema } from '@openfix/shared';
import { useState } from 'react';
import { useAuthActions, useMe } from '../../api/hooks';
import { validate } from '../../lib/validate';
import { Panel, Button, Field, Input, Notice, useToast } from '../../ui';

export function AccountTab() {
  const me = useMe();
  const { changePassword, logout } = useAuthActions();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <Panel title="Account">
      <form
        className="grid grid-cols-1 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const checked = validate(passwordSchema, next);
          if (checked.errors) return setError(checked.errors['_'] ?? 'Invalid password');
          if (next !== repeat) return setError('Passwords do not match');
          setError(null);
          changePassword.mutate(
            { currentPassword: current, newPassword: next },
            {
              onSuccess: () => {
                toast.success('Password changed, other sessions were signed out');
                setCurrent('');
                setNext('');
                setRepeat('');
              },
              onError: (failure) => setError(failure.message),
            },
          );
        }}
      >
        <p className="text-sm text-muted-foreground">Signed in as {me.data?.email}</p>
        <Field label="Current password">
          <Input
            type="password"
            value={current}
            autoComplete="current-password"
            onChange={(event) => setCurrent(event.target.value)}
          />
        </Field>
        <Field label="New password" hint="At least 12 characters.">
          <Input
            type="password"
            value={next}
            autoComplete="new-password"
            onChange={(event) => setNext(event.target.value)}
          />
        </Field>
        <Field label="Repeat new password">
          <Input
            type="password"
            value={repeat}
            autoComplete="new-password"
            onChange={(event) => setRepeat(event.target.value)}
          />
        </Field>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            variant="primary"
            loading={changePassword.isPending}
            disabled={!current || !next}
          >
            Change password
          </Button>
          <Button loading={logout.isPending} onClick={() => logout.mutate()}>
            Log out
          </Button>
        </div>
      </form>
    </Panel>
  );
}
