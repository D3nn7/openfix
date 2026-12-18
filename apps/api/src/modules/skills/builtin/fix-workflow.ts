import type { Skill } from '../skill';

export const FIX_WORKFLOW: Skill = {
  name: 'openfix-fix-workflow',
  origin: 'builtin',
  description:
    'The phases every OpenFix run follows: inventory, audit, fix, verify, readiness. Load it first, before you plan or delegate anything.',
  files: {},
  body: `# Fix workflow

Every run follows the same five phases, for any stack. Do not skip a phase; a phase may be short.

## Scope (the rule that keeps pull requests reviewable)

- **Must fix:** the reported findings and every deployment error you can trace to the repository.
- **Fix when touched:** production-readiness gaps in files you change anyway (for example a Dockerfile you already edit). Keep each one small and low risk.
- **Recommend only:** everything else. Do not change it, list it in the readiness report with a one-line reason.
- Never widen the scope to refactors, formatting or dependency majors that nothing requires.
- **Vulnerabilities:** fix only what a small, safe change can fix (skill \`openfix-dependency-fixes\`). Do not chase deep or peer dependency chains and do not force installs; report what cannot be fixed with \`unfixed\` in \`finish\`.

## Phase 0 - Inventory (before any change)

Write down, from the repository and \`/openfix/context\` (deployment context, if present):

1. Stack: languages, package managers, frameworks, runtime versions.
2. How it is built and started: build pack or deployment type, Dockerfile or compose files, start command, listening port, health endpoint, environment variable names.
3. How it is verified: test, lint, typecheck and build commands, CI workflows.
4. **Baseline:** run install, build, tests and lint now, before editing. Record what fails already. Anything that fails on the baseline is not yours to fix unless it is a finding; do not claim it as a regression or as your result.
5. Deployment history: read the deployment log in the task for the real failure, not the assumed one.

The coordinator keeps this inventory in its plan and hands the relevant parts to the worker.

## Phase 1 - Audit

Compare the inventory against the findings and the checklist of the skill \`openfix-production-readiness\` (and \`openfix-deployment-review\` for container and deployment files). Produce a short prioritized list with three groups: must fix, fix when touched, recommend only. Tell the operator in two or three sentences what you found and what you will do.

## Phase 2 - Fix

Work through the must-fix group, then the fix-when-touched items. One focused delegation per concern, smallest correct change, lockfiles in sync. Root cause first: do not patch a symptom you have not explained.

## Phase 3 - Verify

Re-run the baseline commands and compare with Phase 0. There must be no new failure. If a Dockerfile, compose file or start command changed, test it for real when the skill \`openfix-docker-verification\` is available (build, start, health). If a check cannot run here, say which one and why; never claim it passed.

## Phase 4 - Readiness report

Before you call finish, review the final changes with show_changes and pass a readiness list to finish: one entry per check you looked at, with status \`pass\`, \`fail\`, \`skipped\` or \`recommended\` and a one-line note. \`recommended\` is for gaps you found but deliberately did not change. The platform puts the list into the pull request description.

## Stop conditions

Finish with success=false and a clear reason when the fix would need secrets, access you do not have, a breaking upgrade nobody asked for, or when the baseline is so broken that your change cannot be verified. When some findings are fixed and others are not fixable, finish with success=true and list the others in \`unfixed\`.`,
};
