import type { Skill } from '../skill';

export const DEPENDENCY_FIXES: Skill = {
  name: 'openfix-dependency-fixes',
  origin: 'builtin',
  description:
    'How to fix vulnerable dependencies without chasing the whole dependency tree: classify each finding, fix only what a small and safe change can fix, and report the rest as unfixed with a reason. Load it for every vulnerability finding.',
  files: {},
  body: `# Fixing vulnerable dependencies

Goal: fix every vulnerability that a small, safe change can fix, and say clearly which ones cannot be fixed. Never force a fix. A pull request that fixes six of ten findings cleanly beats one that fixes ten by overriding half of the dependency tree.

## 1. Classify each finding before you edit anything

Find out how the vulnerable package gets into the project:

- **Direct dependency** (listed in the manifest): bump it to the lowest fixed version, staying on the current major version when a fixed release exists there.
- **Transitive dependency**: find the parent chain (\`npm ls <pkg>\`, \`pnpm why <pkg>\`, \`yarn why <pkg>\`, \`pipdeptree -r -p <pkg>\`, \`go mod why -m <mod>\`, \`cargo tree -i <crate>\`, \`mvn dependency:tree\`). Then:
  - The fixed version satisfies the range the parent already allows: update the lockfile only, for that package.
  - The parent pins an older range, but a patch or minor release of the parent allows the fix: bump the parent (it is a direct dependency).
  - Only an override, resolution or constraint would help: allowed when the fixed version keeps the major version the parent asked for and install, build and tests still pass. Otherwise it is not fixable here.
- **Operating system package or base image** (the finding names an image or an apt/apk package): fix it through the base image tag or an upgrade step in the Dockerfile. If the platform enabled hardened images, also read \`openfix-hardened-images\`.

## 2. Not fixable here: report it, do not try

A finding is unfixable in this repository when any of these is true:

- No fixed version exists in a release the parent package or framework supports (the fix would violate a peer dependency range).
- The fix is a new major version of the vulnerable package or of a parent, and the code would need a migration nobody asked for.
- It only works with \`--force\`, \`--legacy-peer-deps\`, \`--ignore-engines\`, or an override that crosses a major version or breaks a peer range.
- The fixed version needs a newer runtime (Node, Python, Java major) than the project targets.
- Install, build or tests fail after the bump, and the failure is not trivially caused by a typo of yours.

For these, do not edit anything for that finding. Put it into the \`unfixed\` list of \`finish\` with its number from the task and one or two concrete sentences (which package, which parent, what blocks it, what a human would have to do). The platform shows it as "cannot be fixed now" and does not retry it.

## 3. Rules

- At most two attempts per finding. A peer dependency conflict ends the attempts at once.
- After each change run install, build and tests (the baseline from phase 0). A bump that causes a new failure is reverted and the finding becomes unfixed.
- Use the package manager for lockfile changes, never edit lockfiles by hand, never silence peer dependency checks.
- Keep the diff to what the fix needs: no mass updates, no unrelated upgrades.
- If a pre-analysis is part of the task, treat it as a hint, not as a fact: verify the plan before you rely on it, and say so when it was wrong.`,
};
