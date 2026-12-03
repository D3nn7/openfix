---
name: ui-design
description: OpenFix UI design rules (Claude.ai look - warm, clean, rounded; shadcn/ui components; ASCII and motion only as accents). Use for any change in apps/web.
---

- Base: Claude.ai feel. Warm cream background (light) / warm charcoal (dark), terracotta accent (`--brand`, `--primary`), generous whitespace, rounded cards (`rounded-xl`), soft borders, no heavy shadows. Light and dark theme via the `.dark` class (`ThemeToggle`, key `openfix-theme`).
- Type: Inter for UI, Source Serif 4 for page titles and big numbers (`font-serif`), JetBrains Mono only for code, diffs, run transcripts, ids and branch names.
- Components: shadcn/ui sources live in `src/components/ui` (do not hand-edit beyond lint fixes; re-add from the registry). Pages use the thin adapters in `src/ui` (`Panel`, `Button`, `Field`/`Input`/`Select`, `Toggle`, `Tabs`, `Dialog`, `ConfirmButton`, `PageHead`, `Stat`, states). Use `cn()` and theme tokens (`bg-card`, `text-muted-foreground`, `text-success` …); no hard-coded colors.
- Layout: shadcn `Sidebar` (icons from lucide-react, `g d` style key hints appear as `Kbd` on hover, system status and user menu in the footer; sheet on mobile). Pages are `PageHead` + a `grid gap-6` of `Panel`s; tables inside a `flush` Panel.
- ASCII and animation are accents, not the style: the logo banner (login/setup), braille `Spinner`, ASCII `ProgressBar`/`AsciiBar`, terminal-like `EmptyState`, blinking caret, and the run transcript/diff. Everything else stays clean UI. Page entrance uses `animate-rise`. Always honor `prefers-reduced-motion`.
- Severity colors: critical `destructive`, high `--high`, medium `warning`, low `info`, info `muted`. Status dots: ok green, warn amber, error red, busy pulses.
- Copy: short, factual, English. Empty states say what to do next. Destructive actions use `ConfirmButton` with a clear title and description.
- Every async view has loading, empty and error states (`QueryBoundary`).
- Check light, dark and phone width with Playwright screenshots before finishing.
