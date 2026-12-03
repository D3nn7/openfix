import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
  EmptyState,
  Field,
  Input,
  Notice,
  Panel,
  QueryBoundary,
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

export function GithubPanel() {
  const query = useGithub();
  const { manifest, refresh, disconnect } = useGithubActions();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [organization, setOrganization] = useState('');
  const flash = params.get('github');

  const { refetch } = query;
  useEffect(() => {
    if (flash === 'created' || flash === 'installed') void refetch();
  }, [flash, refetch]);

  const connect = (): void => {
    manifest.mutate(undefined, {
      onSuccess: ({ postUrl, manifest: body }) => {
        const org = organization.trim();
        const target = org
          ? postUrl.replace(
              '/settings/apps/new',
              `/organizations/${encodeURIComponent(org)}/settings/apps/new`,
            )
          : postUrl;
        submitManifest(target, body);
      },
    });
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
                The app is not installed yet. Install it on the repositories OpenFix may fix.
              </Notice>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-0">Account</TableHead>
                    <TableHead>Repositories</TableHead>
                    <TableHead className="pr-0" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {query.data.installations.map((installation) => (
                    <TableRow key={installation.id}>
                      <TableCell className="pl-0">{installation.account}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {installation.repositorySelection}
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
            {query.data.installUrl ? (
              <div>
                <a
                  href={query.data.installUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={`${linkClass} text-sm`}
                >
                  Install on more repositories →
                </a>
              </div>
            ) : null}
          </div>
        </Panel>
      ) : null}
      {flash === 'created' ? (
        <Notice tone="ok">
          GitHub App created. Now install it on your repositories.{' '}
          <button type="button" className={linkClass} onClick={() => setParams({})}>
            Dismiss
          </button>
        </Notice>
      ) : null}
      {flash === 'installed' ? <EmptyState>Installation updated.</EmptyState> : null}
    </QueryBoundary>
  );
}
