import type { ComponentStatus } from '@openfix/shared';

/** Where a person can fix a component. Infrastructure components have no page. */
const SETTINGS_TAB: Record<string, string> = {
  sources: 'sources',
  apprise: 'notifications',
  llm: 'ai',
  github: 'github',
};

export const settingsPathFor = (componentId: string): string | null => {
  const tab = SETTINGS_TAB[componentId];
  return tab ? `/settings/${tab}` : null;
};

/** Components that need attention; healthy ones are not worth a person's time. */
export const problems = (components: ComponentStatus[]): ComponentStatus[] =>
  components.filter((component) => component.status !== 'ok');
