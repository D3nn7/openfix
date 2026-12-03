---
name: add-source
description: Add a new problem source (for example SonarCloud, SonarQube) to OpenFix by implementing the IssueSource port. Use when integrating another system that reports problems.
---

1. Add the source type to `SOURCE_TYPES` and a config schema in `packages/shared/src/sources.ts`.
2. Create `apps/api/src/modules/sources/<type>/` with:
   - `<type>.client.ts` – typed HTTP client (timeouts, retry on 429/5xx, zod-parsed responses with passthrough).
   - `<type>.source.ts` – implements `IssueSource` (`testConnection`, `collect`).
3. `collect` returns a `SourceSnapshot`: discovered `resources`, `findings` and `scopes`. Mark a scope `complete: false` when any sub-request failed, so existing findings of that scope are not resolved.
4. Fingerprints must be stable: `<kind>:<resourceExternalId>:<identifier>`.
5. Register the source in `modules/sources/registry.ts`.
6. Tests: mapper unit tests with recorded JSON fixtures, one `collect` test with a mocked `fetch` including a partial-failure case.
7. UI: add the type to the source form in `apps/web/src/pages/settings/SourcesTab.tsx`.
