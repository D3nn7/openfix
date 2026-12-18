import {
  DEFAULT_HARDENED_REGISTRY,
  hardenedImagesInputSchema,
  type HardenedImagesSettings,
} from '@openfix/shared';
import { useState } from 'react';
import { useHardenedImages, useSettingsActions } from '../../api/hooks';
import { useDirty } from '../../lib/useDirty';
import { validate } from '../../lib/validate';
import { Button, Field, Input, Notice, Panel, QueryBoundary, Toggle, useToast } from '../../ui';

function HardenedImagesForm({ initial }: { initial: HardenedImagesSettings }) {
  const { hardened } = useSettingsActions();
  const toast = useToast();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [registry, setRegistry] = useState(initial.registry);
  const [username, setUsername] = useState(initial.username);
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { dirty, commit } = useDirty({
    enabled,
    registry,
    username,
    password,
    clearPassword,
  });

  const needsLogin = registry.trim().toLowerCase() === DEFAULT_HARDENED_REGISTRY;
  const savedPassword = initial.hasPassword && !clearPassword;

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const checked = validate(hardenedImagesInputSchema, {
          enabled,
          registry,
          username,
          ...(password ? { password } : {}),
          ...(clearPassword ? { clearPassword: true } : {}),
        });
        if (checked.errors) return setErrors(checked.errors);
        setErrors({});
        hardened.mutate(checked.data, {
          onSuccess: (saved) => {
            setRegistry(saved.registry);
            setUsername(saved.username);
            setPassword('');
            setClearPassword(false);
            commit({
              enabled: saved.enabled,
              registry: saved.registry,
              username: saved.username,
              password: '',
              clearPassword: false,
            });
            toast.success('Hardened image settings saved');
          },
        });
      }}
    >
      <Toggle checked={enabled} onChange={setEnabled} label="Try to use hardened images" />
      {enabled ? (
        <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
          <li>Fix runs move Dockerfile base images to the hardened registry where they exist.</li>
          <li>The overview and each application show whether hardened images are in use.</li>
          <li>If an image does not exist there or cannot be pulled, the run keeps the old one.</li>
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          Off by default. Fix runs leave base images alone unless a vulnerability needs them
          changed.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Registry"
          error={errors['registry']}
          hint={`Host name only. ${DEFAULT_HARDENED_REGISTRY} serves Docker Hardened Images.`}
        >
          <Input
            value={registry}
            placeholder={DEFAULT_HARDENED_REGISTRY}
            onChange={(event) => setRegistry(event.target.value)}
          />
        </Field>
        <span aria-hidden="true" className="hidden sm:block" />
        <Field label="User name (optional)" error={errors['username']}>
          <Input
            value={username}
            autoComplete="off"
            onChange={(event) => setUsername(event.target.value)}
          />
        </Field>
        <Field
          label="Password or access token (optional)"
          error={errors['password']}
          hint={
            savedPassword
              ? 'A password is stored. Enter a new one to replace it.'
              : 'Stored encrypted. Only the worker uses it, never the sandbox.'
          }
        >
          <Input
            type="password"
            value={password}
            autoComplete="new-password"
            placeholder={savedPassword ? '••••••••••••' : ''}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      </div>
      {initial.hasPassword ? (
        <div>
          <Toggle
            checked={clearPassword}
            onChange={setClearPassword}
            label="Remove the stored login"
          />
        </div>
      ) : null}
      {enabled && needsLogin && !savedPassword && !password ? (
        <Notice tone="warn">
          {`${DEFAULT_HARDENED_REGISTRY} needs a Docker login (Docker ID and access token) to pull. Without one, Docker tests cannot pull these images and runs fall back to the current ones. Your Coolify server needs the same login to deploy them.`}
        </Notice>
      ) : null}
      <div>
        <Button type="submit" variant="primary" loading={hardened.isPending} disabled={!dirty}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function HardenedImagesPanel() {
  const settings = useHardenedImages();
  return (
    <Panel
      title="Hardened images"
      description="Prefer minimal, hardened base images when OpenFix fixes a Dockerfile."
    >
      <QueryBoundary query={settings}>
        {settings.data ? <HardenedImagesForm initial={settings.data} /> : null}
      </QueryBoundary>
    </Panel>
  );
}
