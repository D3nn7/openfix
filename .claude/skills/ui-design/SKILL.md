---
name: ui-design
description: OpenFix UI design rules (Claude Code look - terminal feel, ASCII frames, JetBrains Mono, subtle animations, sidebar). Use for any change in apps/web.
---

- Font: JetBrains Mono everywhere (self-hosted via @fontsource). Dark warm background, soft off-white text, dim gray secondary text, one accent: terracotta `#d97757`. Status colors: ok green, warn amber, error red, info blue-gray.
- Structure: left sidebar (ASCII logo, nav with `[g d]` style key hints, system status at the bottom), main area with page title line `> Title`.
- Panels use `<Box title="...">` with box-drawing frames (`╭─ title ───╮`). No shadows, no gradients, no icon libraries; use unicode glyphs (`●`, `○`, `✓`, `✗`, `▸`, `⠋`).
- Buttons look like `[ Save ]`, toggles like `[x]` / `[ ]`, inputs have a `>` prompt feel.
- Animation: braille spinner for pending work, blinking block cursor, typewriter for the logo, progress bars `[████░░░░]`. Always honor `prefers-reduced-motion`.
- Copy: short, factual, English. Empty states say what to do next.
- Every async view has loading, empty and error states.
