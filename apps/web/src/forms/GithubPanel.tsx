import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { GithubInstallation } from '@openfix/shared';
import { errorMessage } from '../api/client';
import { useGithub, useGithubActions } from '../api/hooks';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Button,
  ConfirmButton,
  Field,
  Input,
  Notice,
  Panel,
  QueryBoundary,
  Toggle,
  linkClass,
  useToast,
} from '../ui';

function submitManifest(postUrl: string, manifest: string): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = postUrl;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'manifest';
  field.value = manifest;
  form.append(field);
  document.body.append(form);
  form.submit();
}

function BlockedNotice({ installations }: { installations: GithubInstallation[] }) {
  const blocked = installations.filter((installation) => !installation.allowed);
  if (blocked.length === 0) return null;
  const names = blocked.map((installation) => installation.account).join(', ');
  return (
    <Notice tone="warn">
      {names} {blocked.length === 1 ? 'has' : 'have'} the app installed but{' '}
      {blocked.length === 1 ? 'is' : 'are'} not allowed. OpenFix ignores{' '}
      {blocked.length === 1 ? 'its' : 'their'} repositories until you switch{' '}
      {blocked.length === 1 ? 'it' : 'them'} on.
    </Notice>
  );
}

export function GithubPanel() {
  const query = useGithub();
  const { manifest, install, allow, refresh, disconnect } = useGithubActions();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [organization, setOrganization] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const flash = params.get('github');
  const flashAccount = params.get('account');

  const { refetch } = query;
  useEffect(() => {
    if (flash === 'created' || flash === 'installed') void refetch();
  }, [flash, refetch]);

  const connect = (): void => {
    const org = organization.trim();
    manifest.mutate(
      { public: isPublic, ...(org ? { organization: org } : {}) },
      { onSuccess: ({ postUrl, manifest: body }) => submitManifest(postUrl, body) },
    );
  };

  const installOnAccount = (): void => {
    void install.mutateAsync().then(
      ({ url }) => window.location.assign(url),
      (error: unknown) => toast.error(errorMessage(error)),
    );
  };

  const setAllowed = (
    installations: GithubInstallation[],
    target: GithubInstallation,
    allowed: boolean,
  ): void => {
    const accounts = installations
      .filter((entry) => (entry.id === target.id ? allowed : entry.allowed))
      .map((entry) => entry.account);
    void allow.mutateAsync(accounts).catch((error: unknown) => toast.error(errorMessage(error)));
  };

  return (
    <QueryBoundary query={query}>
      {query.data && !query.data.configured ? (
        <Panel title="GitHub App">
          <div className="grid grid-cols-1 gap-4">
            <p className="text-sm">
              OpenFix pushes branches and opens pull requests through a GitHub App that you own. The
              app is created on GitHub with one click, using a manifest with minimal permissions
              (contents, pull requests: write).
            </p>
            <Field
              label="Organization (optional)"
              hint="Leave empty to create the app under your user."
            >
              <Input
                value={organization}
                onChange={(event) => setOrganization(event.target.value)}
              />
            </Field>
            <div className="grid gap-1">
              <Toggle
                checked={isPublic}
                onChange={setIsPublic}
                label="Allow installation on other organizations"
              />
              <p className="text-xs text-muted-foreground">
                Makes the app public so you can install it on several organizations and users.
                OpenFix only uses accounts you allow, installations by anyone else are ignored.
              </p>
            </div>
            <div>
              <Button variant="primary" loading={manifest.isPending} onClick={connect}>
                Create GitHub App
              </Button>
            </div>
          </div>
        </Panel>
      ) : null}
      {query.data?.configured && query.data.app ? (
        <Panel
          title="GitHub App"
          tone="accent"
          actions={
            <>
              <Button small loading={refresh.isPending} onClick={() => refresh.mutate()}>
                Refresh
              </Button>
              <ConfirmButton
                small
                title="Disconnect the GitHub App?"
                description="OpenFix forgets the app and its key. Open runs cannot push anymore."
                confirmLabel="Disconnect"
                loading={disconnect.isPending}
                onConfirm={() =>
                  disconnect.mutate(undefined, {
                    onSuccess: () => toast.success('GitHub App removed'),
                  })
                }
              >
                Disconnect
              </ConfirmButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-4">
            <div className="flex items-center gap-2 text-sm">
              <Check className="size-4 text-success" aria-hidden="true" />
              <a
                href={query.data.app.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className={linkClass}
              >
                {query.data.app.name}
              </a>
              <span className="text-muted-foreground">({query.data.app.slug})</span>
            </div>
            {query.data.installations.length === 0 ? (
              <Notice tone="warn">
                The app is not installed yet. Install it on every account whose repositories OpenFix
                may fix.
              </Notice>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-0">Account</TableHead>
                    <TableHead>Repositories</TableHead>
                    <TableHead>Allowed</TableHead>
                    <TableHead className="pr-0" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {query.data.installations.map((installation) => (
                    <TableRow key={installation.id}>
                      <TableCell className="pl-0">
                        {installation.account}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {installation.accountType === 'organization' ? 'organization' : 'user'}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {installation.repositorySelection}
                      </TableCell>
                      <TableCell>
                        <Toggle
                          aria-label={`Allow OpenFix to fix repositories of ${installation.account}`}
                          checked={installation.allowed}
                          onChange={(allowed) =>
                            setAllowed(query.data.installations, installation, allowed)
                          }
                        />
                      </TableCell>
                      <TableCell className="pr-0 text-right">
                        <a
                          href={installation.htmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className={linkClass}
                        >
                          Manage
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <BlockedNotice installations={query.data.installations} />
            <div className="flex flex-wrap items-center gap-3">
              <Button small loading={install.isPending} onClick={installOnAccount}>
                Install on another account
              </Button>
              <a
                href={query.data.installUrl ?? query.data.app.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className={`${linkClass} text-sm`}
              >
                Add repositories to an existing installation →
              </a>
            </div>
            <p className="text-xs text-muted-foreground">
              Other organizations can only install the app if it is public. For an app that was
              created private, open its settings on GitHub, then Advanced, and choose Make public.
              OpenFix keeps using only the accounts that are switched on above.
            </p>
          </div>
        </Panel>
      ) : null}
      {flash === 'created' ? (
        <Notice tone="ok">
          GitHub App created. Now install it on the account whose repositories OpenFix may fix.{' '}
          <button type="button" className={linkClass} onClick={() => setParams({})}>
            Dismiss
          </button>
        </Notice>
      ) : null}
      {flash === 'installed' ? (
        <Notice tone="ok">
          {flashAccount
            ? `${flashAccount} is installed and allowed. OpenFix can fix its repositories now.`
            : 'Installation updated. Allow the account below if it is not switched on yet.'}{' '}
          <button type="button" className={linkClass} onClick={() => setParams({})}>
            Dismiss
          </button>
        </Notice>
      ) : null}
    </QueryBoundary>
  );
}
