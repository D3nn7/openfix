---
name: verify
description: Run the full OpenFix verification (typecheck, lint, format check, tests, build) and report only failures. Use before every commit or when asked to check the work.
---

Run from the repo root:

```bash
pnpm verify
```

If it fails, fix the cause (never skip or weaken tests/lint rules), then re-run. For UI changes also take a Playwright screenshot of the touched pages. Report: pass/fail per step and what was fixed.
