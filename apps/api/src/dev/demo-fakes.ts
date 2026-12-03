import type { GithubStatus } from '@openfix/shared';
import type { Container } from '../container';
import type { LlmClient, LlmRequest, LlmResponse } from '../modules/llm/types';
import type { NotificationTransport } from '../modules/notifications/apprise.client';

const USAGE = { inputTokens: 5200, outputTokens: 340 };
const DEMO_REPOS = ['acme/shop', 'acme/api'];

const DEMO_GITHUB_STATUS: GithubStatus = {
  configured: true,
  app: {
    id: 1,
    slug: 'openfix-demo',
    name: 'OpenFix demo',
    htmlUrl: 'https://github.com/apps/openfix-demo',
  },
  installUrl: 'https://github.com/apps/openfix-demo/installations/new',
  installations: [
    {
      id: 1,
      account: 'acme',
      repositorySelection: 'selected',
      htmlUrl: 'https://github.com/settings/installations/1',
    },
  ],
};

export class DemoLlm implements LlmClient {
  async complete(request: LlmRequest): Promise<LlmResponse> {
    const step = request.messages.filter((message) => message.role === 'assistant').length;
    if (step === 0) {
      return {
        text: 'Looking at the repository first.',
        toolCalls: [
          {
            id: 'demo-1',
            name: 'bash',
            input: { command: 'ls -la && git log --oneline | head -3' },
          },
        ],
        stopReason: 'tool_use',
        usage: USAGE,
      };
    }
    if (step === 1) {
      return {
        text: 'Writing down the finding and the intended upgrade path for reviewers.',
        toolCalls: [
          {
            id: 'demo-2',
            name: 'write_file',
            input: {
              path: 'SECURITY_NOTES.md',
              content:
                '# Security notes\n\nPrepared by the OpenFix demo agent (scripted, no LLM).\n',
            },
          },
        ],
        stopReason: 'tool_use',
        usage: USAGE,
      };
    }
    return {
      text: '',
      toolCalls: [
        {
          id: 'demo-3',
          name: 'finish',
          input: {
            success: true,
            summary: 'Demo run: added SECURITY_NOTES.md. A real run would change the code.',
          },
        },
      ],
      stopReason: 'tool_use',
      usage: USAGE,
    };
  }
}

export function createDemoTransport(): NotificationTransport {
  return {
    async send(message) {
      process.stdout.write(`[demo] notification (${message.type}): ${message.title}\n`);
      return { ok: true, message: 'Delivered (demo, nothing is sent)' };
    },
    async health() {
      return { ok: true, message: 'Demo transport (nothing is sent)' };
    },
  };
}

export function installDemoBackends(container: Container, remote: string): void {
  Object.assign(container.github, {
    status: async () => DEMO_GITHUB_STATUS,
    accessibleRepos: async () => new Set(DEMO_REPOS),
    tokenForRepo: async () => ({ token: 'ghs_demo', installationId: 1 }),
    repoInfo: async () => ({ defaultBranch: 'main' }),
    cloneUrl: () => `file://${remote}`,
    openPullRequest: async () => ({
      url: 'https://github.com/acme/shop/pull/42',
      number: 42,
      created: true,
    }),
    comment: async () => undefined,
  });
  const client = new DemoLlm();
  Object.assign(container.llm, {
    resolve: async () => ({
      client,
      config: {
        provider: 'anthropic',
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-sonnet-5-5',
        maxTokens: 8192,
        temperature: 0.2,
        apiKey: 'demo',
      },
    }),
  });
}
