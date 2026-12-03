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
});
