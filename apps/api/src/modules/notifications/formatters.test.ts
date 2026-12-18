import { describe, expect, it } from 'vitest';
import { formatNotification } from './formatters';

describe('formatNotification', () => {
  it('asks for input with the coordinator question and a link to the run', () => {
    const message = formatNotification(
      {
        event: 'fix.needs_input',
        run: {
          id: 'run-1',
          resourceName: 'Shop',
          repoFullName: 'acme/shop',
          summary: null,
          prUrl: null,
        },
        question: 'Pin lodash or use a caret range?',
      },
      'https://openfix.example/',
    );
    expect(message.title).toBe('OpenFix: fix for Shop needs your input');
    expect(message.body).toBe(
      'Pin lodash or use a caret range?\n\nhttps://openfix.example/runs/run-1',
    );
    expect(message.type).toBe('warning');
  });

  it('points to the skill settings for updates', () => {
    const available = formatNotification(
      { event: 'skill.update_available', skill: 'code-audit', repo: 'acme/skills' },
      'https://openfix.example/',
    );
    expect(available.title).toBe('OpenFix: update available for skill code-audit');
    expect(available.body).toContain('acme/skills');
    expect(available.body).toContain('https://openfix.example/settings/skills');

    const applied = formatNotification(
      { event: 'skill.updated', skill: 'code-audit', repo: 'acme/skills' },
      'https://openfix.example',
    );
    expect(applied.title).toBe('OpenFix: skill code-audit updated');
    expect(applied.body).toContain('Applied automatically');
  });
});
