# UI review

Walkthrough of every view in light, dark and phone width, with every interaction clicked through. Each finding has a decision that was implemented in the redesign.

## Cross-cutting

| Finding                                                                                              | Decision                                                                                                              |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Run status says `completed` while the pull request is still open. "Done" before a merge is wrong.    | A run only ends as **PR open**. A background sync reads the pull request and moves it to **Merged** or **PR closed**. |
| Status is a tiny coloured square plus a word. Hard to scan, no hierarchy.                            | One `RunStatusBadge` (shadcn `Badge`) with icon, plain words and the same tone everywhere.                            |
| Seven top-level items, `Notifications` split from `Settings`, `Applications` and `Findings` overlap. | Five items: Overview, Findings, Applications, Runs, Settings. Notifications moved into Settings.                      |
| The sidebar repeats the system status of the dashboard.                                              | Health only shows up where something is wrong (overview alert).                                                       |
| Theme toggle, avatar and logout are three separate controls.                                         | One user menu (`DropdownMenu`) with theme and sign out.                                                               |
| Native `<select>`, custom toast, hand-made tabs and panels.                                          | shadcn `Select`, `Sonner`, `Tabs`, `Card`, `Item`, `ToggleGroup`, `Breadcrumb`.                                       |
| Buttons are disabled without a reason.                                                               | Disabled actions are replaced by a short reason or hidden.                                                            |
| Pages start with long sentences as subtitles.                                                        | One short line, or none.                                                                                              |

## Overview

- Four stat tiles, a bar chart, a system card, recent findings and recent runs: five blocks that repeat other pages.
- New: **Needs you** (runs waiting for an answer or an approval, failed runs), **Open findings** (counts per severity and one _Fix all_ action) and **Recent runs**.

## Findings

- Row actions are inconsistent (`Fix`/`Ignore`, `View run`, a greyed `Fix` without a reason).
- `Fix all (0)` is shown disabled at the top, the group header has an unexplained `Open` link.
- New: one primary action per application (`Fix 3`), a plain reason when a group cannot be fixed.
- Only fixable findings could be selected, so there was no way to triage many findings at once. New: every open, muted or ignored finding can be selected (row, application, select all, shift-click range). The sticky bar offers **Fix**, **Mute** (1, 7, 30, 90 days or custom), **Ignore** and **Reopen**; the same actions are in each row's `⋯` menu. Ignoring or muting open findings can be undone from the toast. Muted findings come back as open when the time is up. Status tabs: Open, Muted, Ignored, Resolved.
- Vulnerabilities without an upstream fix were listed and counted like everything else although nothing can be done about them. New: they sit in a collapsed section _Waiting for an upstream fix_ below the open list, are not counted (sidebar, overview, applications) and do not notify, and move to the open list as soon as the source reports a fix. Setting _Findings → Findings without an upstream fix_ (default on) turns the separation off.

## Applications

- A card grid plus a detail page that repeats findings and runs.
- New: one table (name with status and repository, open findings, last run, a **Fixes** switch). Turning fixes off asks for an optional reason, turning them on is one click, and an application that cannot be fixed says why. The detail page is gone, a click opens the findings of that application.

## Runs

- Eight columns, most of them noise (trigger, tokens, duration), `completed` next to an open pull request.
- New: application, status, result (pull request or short summary), started. Filter: All, Needs you, Active, Finished.

## Run detail

- **Summary** was a small tinted box at the end of the chat, no pull request link in the chat.
- **Changes** printed the raw `git diff` including `diff --git`, `index` and `---/+++` lines for all files in one block.
- Five tabs (Chat, Coordinator, Worker, Changes, Files) and a status bar with five buttons.
- New:
  - A **result card** closes the chat: title by state, readable summary, `Open pull request #42`, changed files, _Review changes_.
  - **Changes** shows one collapsible card per file with line numbers, `+/-` counts and no git header lines.
  - Layout: the chat uses the full page height (messages scroll, composer stays pinned) and is no longer embedded behind tabs. A right-hand inspector holds **Changes**, **Files** and **Logs** (Coordinator/Worker switch). It is inline from 1280px (expandable) and a sheet on smaller screens; a header toggle hides it and _Review changes_ in the result card opens it on Changes.
  - One primary action in the header depending on state (approve, open pull request, none while waiting), everything else in a `⋯` menu.

## Settings

- Seven horizontal tabs, one card per form, save buttons everywhere.
- New: vertical navigation (Sources, AI model, GitHub, Fixing, Notifications, Account). Schedule moved into Sources, the system prompt into AI model, the delivery log into Notifications (with readable event names). _Add Coolify_ is a dialog once a source exists. Save is disabled until something changed.

## Sign in and setup

- Plain forms on an empty page.
- New: centred card with logo, clear errors, step list in the setup wizard.

## Checked

Every view was walked through in dark, light and at 390px width with Playwright (no console errors, no horizontal overflow). Interactions that were clicked through: sign in with a wrong and a right password, all navigation items, legacy URLs (`/dashboard`, `/notifications`, `/applications/:id`, old settings tabs), every filter and the search, finding expand/ignore/reopen, group and row selection with the sticky bar, the fix dialog, the fixes switch and its dialog, run filters, the result card and its pull request link, review changes, the inspector toggle, expand/narrow and sheet mode (1100px and 390px), collapsing diff cards, the file browser, both logs, the `⋯` menu with both confirmations, cancelling a waiting run (composer locks), the composer (send disabled while empty), every settings section, dirty tracking of Save, the add dialogs, the user menu (theme, sign out).
