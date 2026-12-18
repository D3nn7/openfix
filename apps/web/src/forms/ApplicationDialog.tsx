import type { Resource } from '@openfix/shared';
import { Check, X } from 'lucide-react';
import {
  useApplicationChecks,
  useDeveloperMode,
  useHardenedImages,
  useResourceActions,
} from '../api/hooks';
import {
  IMAGE_STATUS_LABEL,
  IMAGE_STATUS_TONE,
  analysisLabel,
  imageSummary,
  isAnalysisRunning,
} from '../lib/fixability';
import { relativeTime } from '../lib/format';
import { Button, Dialog, Notice, StatusDot, Toggle, useToast } from '../ui';
import { ExportMenu } from './ExportMenu';

function ImagesSection({ resource }: { resource: Resource }) {
  const { checkImages } = useApplicationChecks();
  const toast = useToast();
  const check = resource.imageCheck;
  return (
    <section className="grid gap-3" aria-label="Hardened images">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Hardened images</h3>
        <Button
          small
          loading={checkImages.isPending}
          onClick={() =>
            void checkImages.mutateAsync(resource.id).then(() => toast.success('Images checked'))
          }
        >
          Check again
        </Button>
      </div>
      {check ? (
        <>
          <p className="flex items-center gap-2 text-sm">
            <StatusDot tone={IMAGE_STATUS_TONE[check.status]} />
            <span className="font-medium">{IMAGE_STATUS_LABEL[check.status]}</span>
            <span className="text-muted-foreground">checked {relativeTime(check.checkedAt)}</span>
          </p>
          <p className="text-sm text-muted-foreground">{imageSummary(check)}</p>
          {check.images.length > 0 ? (
            <ul className="grid gap-1 rounded-lg border bg-muted/30 p-3 font-mono text-xs">
              {check.images.map((image) => (
                <li key={`${image.stage ?? ''}-${image.ref}`} className="flex items-start gap-2">
                  {image.hardened ? (
                    <Check
                      className="mt-0.5 size-3.5 shrink-0 text-success"
                      aria-label="Hardened"
                    />
                  ) : (
                    <X
                      className="mt-0.5 size-3.5 shrink-0 text-destructive"
                      aria-label="Not hardened"
                    />
                  )}
                  <span className="min-w-0 break-all">
                    {image.ref}
                    {image.stage ? (
                      <span className="text-muted-foreground"> · stage {image.stage}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {check.source ? (
            <p className="text-xs text-muted-foreground">
              Read from <span className="font-mono">{check.source}</span>
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Not checked yet.</p>
      )}
    </section>
  );
}

function AnalysisSection({ resource }: { resource: Resource }) {
  const update = useResourceActions();
  const { analyze } = useApplicationChecks();
  const toast = useToast();
  const developer = useDeveloperMode();
  const { analysis } = resource;
  const running = isAnalysisRunning(analysis);
  const label = analysisLabel(resource.analysisEnabled, analysis);

  return (
    <section className="grid gap-3" aria-label="Pre-analysis">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Pre-analysis</h3>
        <Button
          small
          loading={analyze.isPending || running}
          disabled={!resource.analysisEnabled}
          onClick={() =>
            void analyze.mutateAsync(resource.id).then(() => toast.success('Analysis started'))
          }
        >
          Analyse now
        </Button>
      </div>
      <Toggle
        checked={resource.analysisEnabled}
        disabled={update.isPending}
        onChange={(on) => update.mutate({ id: resource.id, analysisEnabled: on })}
        label="Analyse vulnerabilities before fixing"
      />
      {resource.analysisEnabled ? (
        <p className="text-sm text-muted-foreground">
          After each change, an agent reads the repository (read-only) and notes which
          vulnerabilities can be fixed and which cannot, such as deep peer dependencies. Fix runs
          skip what cannot be fixed.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Off for this application. Fix runs still list what they could not fix.
        </p>
      )}
      {resource.analysisEnabled && analysis ? (
        <div className="grid gap-2">
          <p className="flex items-center gap-2 text-sm">
            <StatusDot tone={label.tone} />
            <span className="font-medium">{label.text}</span>
            <span className="text-muted-foreground">
              {analysis.finishedAt
                ? `finished ${relativeTime(analysis.finishedAt)}`
                : `started ${relativeTime(analysis.createdAt)}`}
              {` · ${analysis.findingCount} ${analysis.findingCount === 1 ? 'vulnerability' : 'vulnerabilities'}`}
            </span>
          </p>
          {analysis.summary ? (
            <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm whitespace-pre-line">
              {analysis.summary}
            </p>
          ) : null}
          {analysis.status === 'failed' && analysis.error ? (
            <Notice tone="error">{analysis.error}</Notice>
          ) : null}
          {developer ? (
            <div className="flex flex-wrap items-center gap-2">
              <ExportMenu
                path={`/api/analyses/${analysis.id}/export`}
                label="Export analysis"
                small
              />
              <span className="text-xs text-muted-foreground">Developer mode</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Pre-analysis and base-image check of one application. Reads the live resource, so it follows a running analysis. */
export function ApplicationDialog({
  resource,
  onClose,
}: {
  resource: Resource;
  onClose: () => void;
}) {
  const hardened = useHardenedImages();
  return (
    <Dialog title={resource.name} onClose={onClose}>
      <div className="grid gap-6">
        <AnalysisSection resource={resource} />
        {hardened.data?.enabled && resource.kind === 'application' ? (
          <ImagesSection resource={resource} />
        ) : null}
      </div>
    </Dialog>
  );
}
