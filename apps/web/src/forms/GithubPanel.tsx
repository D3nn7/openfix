import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useGithub, useGithubActions } from '../api/hooks';
import {
  Box,
  Button,
  ConfirmButton,
  EmptyState,
  Field,
  Input,
  Notice,
  QueryBoundary,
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
        <Box title="GitHub App">
          <div className="stack-sm">
            <p>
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
        </Box>
      ) : null}
      {query.data?.configured && query.data.app ? (
        <Box
          title="GitHub App"
          tone="accent"
          actions={
            <>
              <Button small loading={refresh.isPending} onClick={() => refresh.mutate()}>
                Refresh
              </Button>{' '}
              <ConfirmButton
                small
                confirmLabel="Remove?"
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
          <div className="stack-sm">
            <div>
              <span className="ok">✓</span>{' '}
              <a href={query.data.app.htmlUrl} target="_blank" rel="noreferrer">
                {query.data.app.name}
              </a>{' '}
              <span className="faint">({query.data.app.slug})</span>
            </div>
            {query.data.installations.length === 0 ? (
              <Notice tone="warn">
                The app is not installed yet. Install it on the repositories OpenFix may fix.
              </Notice>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Repositories</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {query.data.installations.map((installation) => (
                    <tr key={installation.id}>
                      <td>{installation.account}</td>
                      <td className="dim">{installation.repositorySelection}</td>
                      <td>
                        <a href={installation.htmlUrl} target="_blank" rel="noreferrer">
                          manage
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {query.data.installUrl ? (
              <div>
                <a href={query.data.installUrl} target="_blank" rel="noreferrer">
                  ▸ Install on more repositories
                </a>
              </div>
            ) : null}
          </div>
        </Box>
      ) : null}
      {flash === 'created' ? (
        <Notice tone="ok">
          GitHub App created. Now install it on your repositories.{' '}
          <button className="linkish" onClick={() => setParams({})}>
            dismiss
          </button>
        </Notice>
      ) : null}
      {flash === 'installed' ? <EmptyState>Installation updated.</EmptyState> : null}
    </QueryBoundary>
  );
}
