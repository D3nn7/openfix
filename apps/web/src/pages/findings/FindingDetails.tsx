import { advisoryIdOf, vulnerabilityReferences, type Finding } from '@openfix/shared';
import { ExternalLink, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { useAdvisory, useResetFixability } from '../../api/hooks';
import { detailBool, detailNumber, detailString, formatEpss, safeHttpUrl } from '../../lib/finding';
import { FIXABILITY_SOURCE_LABEL } from '../../lib/fixability';
import { Button, Spinner, linkClass, useToast } from '../../ui';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

function ExternalAnchor({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1.5 rounded-md border bg-secondary/60 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-accent"
    >
      {children}
      <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
    </a>
  );
}

/** What the pre-analysis or a fix run found out about fixing this vulnerability. */
function FixabilityNote({ finding }: { finding: Finding }) {
  const reset = useResetFixability();
  const toast = useToast();
  const { state, reason, plan, source } = finding.fixability;
  if (state === 'blocked') {
    return (
      <div className="grid gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
        <p className="font-medium">Cannot be fixed right now</p>
        {reason ? <p className="whitespace-pre-line">{reason}</p> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {source ? <span>{FIXABILITY_SOURCE_LABEL[source]}</span> : null}
          <Button
            small
            loading={reset.isPending}
            onClick={() =>
              void reset
                .mutateAsync(finding.id)
                .then(() => toast.success('The next analysis or fix run looks at it again'))
            }
          >
            Try again
          </Button>
        </div>
      </div>
    );
  }
  if (state === 'fixable' && (plan || reason)) {
    return (
      <div className="grid gap-1 rounded-lg border bg-muted/50 px-3 py-2 text-sm">
        <p className="font-medium">Pre-analysis: can be fixed</p>
        {reason ? <p className="text-muted-foreground">{reason}</p> : null}
        {plan ? (
          <p>
            <span className="text-muted-foreground">Plan: </span>
            {plan}
          </p>
        ) : null}
      </div>
    );
  }
  return null;
}

function VulnerabilityDetails({ finding }: { finding: Finding }) {
  const { details } = finding;
  const id = advisoryIdOf(details);
  const advisory = useAdvisory(finding.id, id !== null);
  const references = vulnerabilityReferences(details);
  const cvss = detailNumber(details, 'cvss');
  const epss = detailNumber(details, 'epss');
  const installed = detailString(details, 'installedVersion');
  const fixedIn = detailString(details, 'fixedIn');
  const pkg = detailString(details, 'package');
  const extra = (advisory.data?.references ?? []).filter(
    (reference) => !references.some((known) => known.url === reference.url),
  );

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {id ? (
          <Badge variant="outline" className="font-mono">
            {id}
          </Badge>
        ) : null}
        {cvss !== null ? <Badge variant="secondary">CVSS {cvss}</Badge> : null}
        {epss !== null ? <Badge variant="secondary">EPSS {formatEpss(epss)}</Badge> : null}
        {detailBool(details, 'knownExploited') ? (
          <Badge className="border-destructive/30 bg-destructive/15 text-destructive">
            <ShieldAlert /> Known exploited
          </Badge>
        ) : null}
      </div>

      {pkg && fixedIn ? (
        <p className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm">
          Upgrade <span className="font-mono font-medium">{pkg}</span>
          {installed ? (
            <>
              {' '}
              from <span className="font-mono">{installed}</span>
            </>
          ) : null}{' '}
          to <span className="font-mono font-medium">{fixedIn}</span>.
        </p>
      ) : (
        <p className="rounded-lg border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          {finding.summary}
        </p>
      )}

      <FixabilityNote finding={finding} />

      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Package">
          <span className="font-mono">{pkg ?? '–'}</span>
          {detailString(details, 'packageType') ? (
            <span className="text-muted-foreground"> · {detailString(details, 'packageType')}</span>
          ) : null}
        </Fact>
        <Fact label="Installed">
          <span className="font-mono">{installed ?? '–'}</span>
        </Fact>
        <Fact label="Fixed in">
          <span className="font-mono">{fixedIn ?? 'no fix yet'}</span>
        </Fact>
        <Fact label="Image">
          <span className="font-mono text-xs">{detailString(details, 'image') ?? '–'}</span>
        </Fact>
      </dl>

      {references.length > 0 ? (
        <div className="grid gap-2">
          <h4 className="text-xs font-medium text-muted-foreground">References</h4>
          <div className="flex flex-wrap gap-2">
            {references.map((reference) => (
              <ExternalAnchor key={reference.url} href={reference.url}>
                {reference.label}
              </ExternalAnchor>
            ))}
          </div>
        </div>
      ) : null}

      {id ? (
        <div className="grid gap-2">
          <h4 className="text-xs font-medium text-muted-foreground">Advisory (OSV)</h4>
          {advisory.isPending ? (
            <p className="text-sm text-muted-foreground">
              <Spinner /> Looking up details…
            </p>
          ) : advisory.data ? (
            <div className="grid gap-3 rounded-lg border bg-background/40 p-3 text-sm">
              {advisory.data.summary ? (
                <p className="font-medium">{advisory.data.summary}</p>
              ) : null}
              {advisory.data.details ? (
                <p className="line-clamp-6 whitespace-pre-line text-muted-foreground">
                  {advisory.data.details}
                </p>
              ) : null}
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
                {advisory.data.published ? (
                  <Fact label="Published">{advisory.data.published.slice(0, 10)}</Fact>
                ) : null}
                {advisory.data.fixedVersions.length > 0 ? (
                  <Fact label="Fixed versions">
                    <span className="font-mono">{advisory.data.fixedVersions.join(', ')}</span>
                  </Fact>
                ) : null}
                {advisory.data.aliases.length > 0 ? (
                  <Fact label="Aliases">
                    <span className="font-mono text-xs">{advisory.data.aliases.join(', ')}</span>
                  </Fact>
                ) : null}
              </dl>
              {extra.length > 0 ? (
                <ul className="grid gap-1 text-xs">
                  {extra.slice(0, 6).map((reference) => (
                    <li key={reference.url} className="truncate">
                      <a
                        href={reference.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className={linkClass}
                      >
                        {reference.url}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No extra details available right now. Use the links above.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function DeploymentDetails({ finding }: { finding: Finding }) {
  const { details } = finding;
  const url = safeHttpUrl(detailString(details, 'deploymentUrl'));
  const commit = detailString(details, 'commit');
  const log = detailString(details, 'logTail');
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{finding.summary}</p>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
        <Fact label="Commit">
          <span className="font-mono">{commit ? commit.slice(0, 10) : '–'}</span>
        </Fact>
        <Fact label="Failed at">{detailString(details, 'failedAt')?.slice(0, 19) ?? '–'}</Fact>
        <Fact label="Deployment">
          {url ? (
            <a href={url} target="_blank" rel="noreferrer noopener" className={linkClass}>
              Open in Coolify
            </a>
          ) : (
            '–'
          )}
        </Fact>
      </dl>
      {log ? (
        <pre className="max-h-64 overflow-auto rounded-lg border bg-background/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {log}
        </pre>
      ) : null}
    </div>
  );
}

export function FindingDetails({ finding }: { finding: Finding }) {
  if (finding.kind === 'vulnerability') return <VulnerabilityDetails finding={finding} />;
  if (finding.kind === 'deployment_failed') return <DeploymentDetails finding={finding} />;
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">{finding.summary}</p>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Fact label="Status">{detailString(finding.details, 'status') ?? '–'}</Fact>
        <Fact label="Resource type">{detailString(finding.details, 'resourceKind') ?? '–'}</Fact>
      </dl>
    </div>
  );
}
