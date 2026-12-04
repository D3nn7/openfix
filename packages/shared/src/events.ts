import { z } from 'zod';

export const NOTIFICATION_EVENTS = [
  {
    id: 'finding.new',
    label: 'New findings',
    description: 'A check detected new problems.',
    defaultEnabled: true,
  },
  {
    id: 'finding.resolved',
    label: 'Findings resolved',
    description: 'Problems disappeared on the latest check.',
    defaultEnabled: false,
  },
  {
    id: 'check.failed',
    label: 'Check failed',
    description: 'A source could not be checked (unreachable, invalid token, rate limit).',
    defaultEnabled: true,
  },
  {
    id: 'fix.started',
    label: 'Fix started',
    description: 'A sandbox fix run started.',
    defaultEnabled: false,
  },
  {
    id: 'fix.awaiting_approval',
    label: 'Fix awaiting approval',
    description: 'A fix is ready and waits for approval before a pull request is created.',
    defaultEnabled: true,
  },
  {
    id: 'fix.needs_input',
    label: 'Fix needs your input',
    description: 'The coordinator asked a question and waits for your answer.',
    defaultEnabled: true,
  },
  {
    id: 'fix.pr_created',
    label: 'Pull request created',
    description: 'A fix was pushed and a pull request was opened.',
    defaultEnabled: true,
  },
  {
    id: 'fix.failed',
    label: 'Fix failed',
    description: 'A sandbox fix run failed.',
    defaultEnabled: true,
  },
  {
    id: 'fix.limit_reached',
    label: 'Auto-fix limit reached',
    description: 'The daily auto-fix run limit was reached.',
    defaultEnabled: true,
  },
  {
    id: 'skill.update_available',
    label: 'Skill update available',
    description: 'A newer version of an external skill was found and waits for your review.',
    defaultEnabled: true,
  },
  {
    id: 'skill.updated',
    label: 'Skill updated',
    description: 'An external skill was updated automatically.',
    defaultEnabled: false,
  },
] as const;

export const NOTIFICATION_EVENT_IDS = NOTIFICATION_EVENTS.map((event) => event.id) as [
  NotificationEvent,
  ...NotificationEvent[],
];

export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]['id'];

export const notificationEventSchema = z.enum([
  'finding.new',
  'finding.resolved',
  'check.failed',
  'fix.started',
  'fix.awaiting_approval',
  'fix.needs_input',
  'fix.pr_created',
  'fix.failed',
  'fix.limit_reached',
  'skill.update_available',
  'skill.updated',
]);

export const DEFAULT_ENABLED_EVENTS: NotificationEvent[] = NOTIFICATION_EVENTS.filter(
  (event) => event.defaultEnabled,
).map((event) => event.id);
