---
name: add-notification-event
description: Add a new notification event type to OpenFix (catalog, formatting, emit point, UI toggle). Use when a new action should be able to notify the user.
---

1. Add the event id and metadata (label, description, default severity, default enabled) to `packages/shared/src/events.ts`.
2. Add a formatter in `apps/api/src/modules/notifications/formatters.ts` returning `{ title, body, type }`.
3. Emit it via `NotificationService.emit(event, payload)` at the domain point where it happens (never from routes).
4. The UI reads the catalog from the API, so the subscription matrix picks it up automatically.
5. Test: emitting reaches only targets subscribed to the event.
