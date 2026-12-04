import { SKILL_PRESETS, type DiscoverSkillsResult, type ExternalSkill } from '@openfix/shared';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useSkillActions, useSkillContent, useSkillDiff, useSkills } from '../../api/hooks';
import { errorMessage } from '../../api/client';
import { relativeTime } from '../../lib/format';
import {
  Button,
  ConfirmButton,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Notice,
  Panel,
  QueryBoundary,
  Toggle,
  linkClass,
  useToast,
} from '../../ui';
import { Markdown } from '../../ui';
import { DiffView } from '../run/DiffView';

type Viewing = { id: string; name: string } | { builtin: string; name: string };

function SkillContentDialog({ target, onClose }: { target: Viewing; onClose: () => void }) {
  const content = useSkillContent('id' in target ? { id: target.id } : { builtin: target.builtin });
  return (
    <Dialog title={target.name} onClose={onClose} wide>
      <QueryBoundary query={content}>
        {content.data ? (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">{content.data.description}</p>
            <div className="rounded-md border p-4">
              <Markdown text={content.data.body} />
            </div>
            {content.data.files.map((file) => (
              <details key={file.path} className="rounded-md border">
                <summary className="cursor-pointer px-4 py-2 font-mono text-xs">
                  {file.path}
                </summary>
                <pre className="max-h-80 overflow-auto border-t p-4 font-mono text-xs whitespace-pre-wrap">
                  {file.content}
                </pre>
              </details>
            ))}
          </div>
        ) : null}
      </QueryBoundary>
    </Dialog>
  );
}

function ReviewDialog({ skill, onClose }: { skill: ExternalSkill; onClose: () => void }) {
  const update = skill.update;
  const diff = useSkillDiff(update ? skill.id : null, update?.commitSha ?? '');
  const { apply, dismiss } = useSkillActions();
  const toast = useToast();
  if (!update) return null;
  return (
    <Dialog title={`Review update of ${skill.name}`} onClose={onClose} wide>
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          <span className="font-mono">{skill.commitSha.slice(0, 7)}</span>
          {' → '}
          <span className="font-mono">{update.commitSha.slice(0, 7)}</span>. The agents keep using
          the current version until you apply this one. Read the instructions below: a skill is text
          the agents follow.
        </p>
        <QueryBoundary query={diff}>
          {diff.data ? (
            diff.data.patch ? (
              <DiffView patch={diff.data.patch} />
            ) : (
              <Notice>No content changes.</Notice>
            )
          ) : null}
        </QueryBoundary>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            loading={dismiss.isPending}
            onClick={() => {
              void dismiss.mutateAsync(skill.id).then(
                () => {
                  toast.success('Update dismissed');
                  onClose();
                },
                (error: unknown) => toast.error(errorMessage(error)),
              );
            }}
          >
            Dismiss
          </Button>
          <Button
            variant="primary"
            loading={apply.isPending}
            disabled={!diff.data}
            onClick={() => {
              void apply.mutateAsync({ id: skill.id, commitSha: update.commitSha }).then(
                () => {
                  toast.success('Update applied');
                  onClose();
                },
                (error: unknown) => toast.error(errorMessage(error)),
              );
            }}
          >
            Apply update
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function ExternalRow({
  skill,
  onView,
  onReview,
}: {
  skill: ExternalSkill;
  onView: () => void;
  onReview: () => void;
}) {
  const { update, remove, check } = useSkillActions();
  const toast = useToast();
  const [confirmAuto, setConfirmAuto] = useState(false);
  const fail = (error: unknown) => toast.error(errorMessage(error));

  return (
    <TableRow>
      <TableCell className="max-w-sm pl-5 whitespace-normal">
        <span className="font-medium">{skill.name}</span>
        <div className="text-xs text-muted-foreground">{skill.description}</div>
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <a
            className={linkClass}
            href={skill.url}
            target="_blank"
            rel="noreferrer noopener"
            title={`${skill.repo}/${skill.path}`}
          >
            {skill.repo}@{skill.commitSha.slice(0, 7)}
          </a>
          <span>{skill.license ?? 'no license'}</span>
          <span>
            {skill.fileCount} file{skill.fileCount === 1 ? '' : 's'}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <Toggle
          aria-label={`Use ${skill.name} in fix runs`}
          checked={skill.enabled}
          onChange={(enabled) => {
            void update.mutateAsync({ id: skill.id, patch: { enabled } }).catch(fail);
          }}
        />
      </TableCell>
      <TableCell>
        <Toggle
          aria-label={`Apply updates of ${skill.name} without review`}
          checked={skill.autoApply}
          onChange={(autoApply) => {
            if (autoApply) setConfirmAuto(true);
            else void update.mutateAsync({ id: skill.id, patch: { autoApply } }).catch(fail);
          }}
        />
      </TableCell>
      <TableCell className="whitespace-normal">
        {skill.update ? (
          <Badge variant="outline" className="border-warning/50 text-warning">
            Update waiting
          </Badge>
        ) : skill.lastError ? (
          <span className="text-xs text-destructive">{skill.lastError}</span>
        ) : (
          <span className="text-xs text-muted-foreground">
            {skill.lastCheckedAt ? `Checked ${relativeTime(skill.lastCheckedAt)}` : 'Not checked'}
          </span>
        )}
      </TableCell>
      <TableCell className="pr-5 text-right">
        <span className="inline-flex flex-wrap justify-end gap-2">
          {skill.update ? (
            <Button small variant="primary" onClick={onReview}>
              Review update
            </Button>
          ) : null}
          <Button small onClick={onView}>
            View
          </Button>
          <Button
            small
            loading={check.isPending}
            onClick={() => {
              void check.mutateAsync(skill.id).catch(fail);
            }}
          >
            Check
          </Button>
          <ConfirmButton
            small
            loading={remove.isPending}
            title={`Remove ${skill.name}?`}
            description="The skill is no longer available to the agents. You can add it again later."
            confirmLabel="Remove"
            onConfirm={() => {
              void remove.mutateAsync(skill.id).catch(fail);
            }}
          >
            Remove
          </ConfirmButton>
        </span>
        <ConfirmDialog
          open={confirmAuto}
          onOpenChange={setConfirmAuto}
          title={`Apply updates of ${skill.name} automatically?`}
          description="New versions are used by the agents without your review. Only do this for sources you trust. You still get a notification."
          confirmLabel="Apply automatically"
          cancelLabel="Review manually"
          destructive={false}
          onConfirm={() => {
            void update.mutateAsync({ id: skill.id, patch: { autoApply: true } }).catch(fail);
          }}
        />
      </TableCell>
    </TableRow>
  );
}

function AddSkillDialog({ onClose }: { onClose: () => void }) {
  const { discover, add } = useSkillActions();
  const toast = useToast();
  const [repo, setRepo] = useState('');
  const [found, setFound] = useState<DiscoverSkillsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const preset = SKILL_PRESETS.find((entry) => entry.repo === found?.repo);

  const search = (value: string): void => {
    setError(null);
    setFound(null);
    void discover.mutateAsync({ repo: value }).then(setFound, (failure: unknown) => {
      setError(errorMessage(failure));
    });
  };

  return (
    <Dialog title="Add skills from GitHub" onClose={onClose}>
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          Skills are folders with a SKILL.md. They are pinned to a commit, start disabled and are
          never executed: only their text files are read.
        </p>
        <div className="flex flex-wrap gap-2" aria-label="Popular sources">
          {SKILL_PRESETS.map((entry) => (
            <Button
              small
              key={entry.id}
              title={entry.description}
              onClick={() => {
                setRepo(entry.repo);
                search(entry.repo);
              }}
            >
              {entry.label}
            </Button>
          ))}
        </div>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (repo.trim()) search(repo);
          }}
        >
          <Field label="Repository" hint="owner/repo or a github.com URL" error={error}>
            <Input
              value={repo}
              placeholder="owner/repo"
              onChange={(event) => setRepo(event.target.value)}
            />
          </Field>
          <div>
            <Button type="submit" loading={discover.isPending} disabled={!repo.trim()}>
              Find skills
            </Button>
          </div>
        </form>
        {found ? (
          <div className="grid gap-3">
            {preset ? <Notice>{preset.description}</Notice> : null}
            {found.truncated ? (
              <Notice tone="warn">
                The repository is very large, so GitHub cut its listing off. Some skills may be
                missing.
              </Notice>
            ) : null}
            {found.skills.length === 0 ? (
              <EmptyState>No SKILL.md found in {found.repo}.</EmptyState>
            ) : (
              <ul className="grid max-h-72 gap-1 overflow-y-auto rounded-md border p-1">
                {found.skills.map((skill) => (
                  <li
                    key={skill.path}
                    className="flex items-center justify-between gap-3 rounded-sm px-3 py-1.5 hover:bg-accent/40"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{skill.name}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">
                        {skill.path || '(repository root)'}
                      </span>
                    </span>
                    {skill.alreadyAdded ? (
                      <span className="text-xs text-muted-foreground">Added</span>
                    ) : (
                      <Button
                        small
                        loading={adding === skill.path}
                        disabled={adding !== null}
                        onClick={() => {
                          setAdding(skill.path);
                          void add
                            .mutateAsync({ repo: found.repo, path: skill.path, ref: found.ref })
                            .then(
                              (added) => {
                                toast.success(`${added.name} added. Enable it when you are ready`);
                                setFound({
                                  ...found,
                                  skills: found.skills.map((entry) =>
                                    entry.path === skill.path
                                      ? { ...entry, alreadyAdded: true }
                                      : entry,
                                  ),
                                });
                              },
                              (failure: unknown) => toast.error(errorMessage(failure)),
                            )
                            .finally(() => setAdding(null));
                        }}
                      >
                        Add
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        <div className="flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function SkillsSection() {
  const skills = useSkills();
  const { checkAll } = useSkillActions();
  const toast = useToast();
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const external = skills.data?.external ?? [];
  const reviewed = external.find((skill) => skill.id === reviewing) ?? null;

  return (
    <>
      <Panel
        title="Built-in skills"
        description="Playbooks that ship with OpenFix. They are always available to the agents."
        flush
      >
        <QueryBoundary query={skills}>
          <Table>
            <TableBody>
              {(skills.data?.builtin ?? []).map((skill) => (
                <TableRow key={skill.name}>
                  <TableCell className="pl-5 font-medium whitespace-nowrap">{skill.name}</TableCell>
                  <TableCell className="text-muted-foreground whitespace-normal">
                    {skill.description}
                    {skill.requiresDocker ? (
                      <span className="ml-2 text-xs">(only with Docker testing)</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    <Button
                      small
                      onClick={() => setViewing({ builtin: skill.name, name: skill.name })}
                    >
                      View
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </QueryBoundary>
      </Panel>
      <Panel
        title="External skills"
        description="Pinned to a commit and checked for updates once a day. New versions wait for your review."
        flush
        actions={
          <>
            <Button
              small
              loading={checkAll.isPending}
              disabled={external.length === 0}
              onClick={() => {
                void checkAll.mutateAsync().then(
                  (result) =>
                    toast.success(
                      result.updatesAvailable + result.applied > 0
                        ? `${result.updatesAvailable + result.applied} update${result.updatesAvailable + result.applied === 1 ? '' : 's'} found`
                        : result.failed > 0
                          ? `${result.failed} check${result.failed === 1 ? '' : 's'} failed`
                          : 'Everything is up to date',
                    ),
                  (error: unknown) => toast.error(errorMessage(error)),
                );
              }}
            >
              Check now
            </Button>
            <Button small variant="primary" onClick={() => setAdding(true)}>
              Add skill
            </Button>
          </>
        }
      >
        <QueryBoundary query={skills}>
          <div className="border-b px-5 py-3">
            <Notice tone="warn">
              A skill is text the agents follow while they work on your code. Add sources you trust
              and read what you enable. Nothing runs from a skill, and skills cannot widen the
              sandbox rules.
            </Notice>
          </div>
          {external.length === 0 ? (
            <EmptyState>
              No external skill yet. Add one from a repository such as Superpowers or Trail of Bits.
            </EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Skill</TableHead>
                  <TableHead>Use</TableHead>
                  <TableHead>Auto-apply</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-5" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {external.map((skill) => (
                  <ExternalRow
                    key={skill.id}
                    skill={skill}
                    onView={() => setViewing({ id: skill.id, name: skill.name })}
                    onReview={() => setReviewing(skill.id)}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </QueryBoundary>
      </Panel>
      {viewing ? <SkillContentDialog target={viewing} onClose={() => setViewing(null)} /> : null}
      {reviewed ? <ReviewDialog skill={reviewed} onClose={() => setReviewing(null)} /> : null}
      {adding ? <AddSkillDialog onClose={() => setAdding(false)} /> : null}
    </>
  );
}
