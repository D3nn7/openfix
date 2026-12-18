import type { RunEvent } from '@openfix/shared';
import { describe, expect, it } from 'vitest';
import type { LlmClient, LlmRequest, LlmResponse, ToolCall } from '../llm/types';
import { runAgent, type AgentDeps } from './agent-loop';
import type { ToolExecutor } from './tools';

const usage = { inputTokens: 1, outputTokens: 1 };

function scriptedLlm(
  responses: Array<Partial<LlmResponse>>,
): LlmClient & { requests: LlmRequest[] } {
  const requests: LlmRequest[] = [];
  return {
    requests,
    async complete(request) {
      requests.push({ ...request, messages: structuredClone(request.messages) });
      const next = responses[requests.length - 1];
      if (!next) throw new Error('script exhausted');
      return { text: '', toolCalls: [], stopReason: 'end', usage, ...next };
    },
  };
}

function toolCall(id: string, name: string, input: Record<string, unknown> = {}): ToolCall {
  return { id, name, input };
}

function harness(llm: LlmClient, overrides: Partial<AgentDeps> = {}) {
  const events: RunEvent[] = [];
  const executed: string[] = [];
  const tools: ToolExecutor = {
    definitions: () => [],
    async execute(call) {
      executed.push(call.name);
      if (call.name === 'finish') {
        return {
          output: 'Finished.',
          isError: false,
          finish: { success: true, summary: String(call.input.summary ?? 'done') },
        };
      }
      return { output: `ran ${call.name}`, isError: false };
    },
  };
  const deps: AgentDeps = {
    agent: 'coordinator',
    llm,
    tools,
    emit: async (event) => {
      events.push(event);
    },
    pullUserMessages: async () => [],
    isCancelled: async () => false,
    ...overrides,
  };
  return { deps, events, executed };
}

const config = {
  system: 'sys',
  history: [{ role: 'user' as const, text: 'task' }],
  maxSteps: 10,
  maxTokens: 100,
  temperature: 0,
};

describe('runAgent', () => {
  it('executes tool calls until finish is called', async () => {
    const llm = scriptedLlm([
      { text: 'checking', toolCalls: [toolCall('1', 'bash')], stopReason: 'tool_use' },
      { toolCalls: [toolCall('2', 'finish', { summary: 'fixed' })], stopReason: 'tool_use' },
    ]);
    const { deps, events, executed } = harness(llm);
    const outcome = await runAgent(deps, config);
    expect(outcome).toEqual({ kind: 'finished', success: true, summary: 'fixed' });
    expect(executed).toEqual(['bash', 'finish']);
    expect(events.map((event) => event.type)).toEqual([
      'usage',
      'assistant',
      'tool_call',
      'tool_result',
      'usage',
      'tool_call',
      'tool_result',
    ]);
    const second = llm.requests[1];
    expect(second?.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
  });

  it('nudges a reply without tool calls and finishes after repeated silence', async () => {
    const llm = scriptedLlm([{ text: 'a' }, { text: 'b' }, { text: 'all good' }]);
    const { deps, events } = harness(llm);
    const outcome = await runAgent(deps, config);
    expect(outcome).toEqual({ kind: 'finished', success: true, summary: 'all good' });
    expect(events.filter((event) => event.type === 'user')).toHaveLength(2);
  });

  it('asks the model to continue after a max_tokens cut', async () => {
    const llm = scriptedLlm([
      { text: 'partial', stopReason: 'max_tokens' },
      { toolCalls: [toolCall('1', 'finish')], stopReason: 'tool_use' },
    ]);
    const { deps } = harness(llm);
    const outcome = await runAgent(deps, config);
    expect(outcome.kind).toBe('finished');
    expect(llm.requests[1]?.messages.at(-1)).toMatchObject({ role: 'user' });
  });

  it('injects user chat messages before the next model call', async () => {
    const llm = scriptedLlm([
      { toolCalls: [toolCall('1', 'bash')], stopReason: 'tool_use' },
      { toolCalls: [toolCall('2', 'finish')], stopReason: 'tool_use' },
    ]);
    const queue = [[], ['please also add a test']];
    const { deps } = harness(llm, { pullUserMessages: async () => queue.shift() ?? [] });
    await runAgent(deps, config);
    const second = llm.requests[1]?.messages ?? [];
    expect(
      second.some((message) => message.role === 'user' && message.text.includes('add a test')),
    ).toBe(true);
  });

  it('stops when cancelled', async () => {
    const llm = scriptedLlm([{ toolCalls: [toolCall('1', 'bash')], stopReason: 'tool_use' }]);
    let calls = 0;
    const { deps, executed } = harness(llm, { isCancelled: async () => (calls += 1) > 1 });
    expect(await runAgent(deps, config)).toEqual({ kind: 'cancelled' });
    expect(executed).toEqual(['bash']);
  });

  it('gives up after max steps', async () => {
    const llm = scriptedLlm(
      Array.from({ length: 3 }, (_, index) => ({
        toolCalls: [toolCall(String(index), 'bash')],
        stopReason: 'tool_use' as const,
      })),
    );
    const { deps } = harness(llm);
    expect(await runAgent(deps, { ...config, maxSteps: 3 })).toEqual({ kind: 'max_steps' });
  });

  it('tags every event with the agent that produced it', async () => {
    const llm = scriptedLlm([
      { text: 'on it', toolCalls: [toolCall('1', 'bash')], stopReason: 'tool_use' },
      { toolCalls: [toolCall('2', 'finish')], stopReason: 'tool_use' },
    ]);
    const { deps, events } = harness(llm, { agent: 'worker' });
    await runAgent(deps, config);
    const owned = events.filter((event) => event.type !== 'status' && event.type !== 'note');
    expect(owned.length).toBeGreaterThan(0);
    for (const event of owned) expect(event).toMatchObject({ agent: 'worker' });
  });

  it('ends the turn with a reply when the agent is interactive', async () => {
    const llm = scriptedLlm([{ text: 'Should I also touch the lockfile?' }]);
    const { deps, events } = harness(llm);
    const outcome = await runAgent(deps, { ...config, interactive: true });
    expect(outcome).toEqual({ kind: 'replied', text: 'Should I also touch the lockfile?' });
    expect(events.filter((event) => event.type === 'user')).toHaveLength(0);
  });

  it('still nudges a silent interactive agent that has nothing to say', async () => {
    const llm = scriptedLlm([{ text: '' }, { toolCalls: [toolCall('1', 'finish')] }]);
    const { deps } = harness(llm);
    const outcome = await runAgent(deps, { ...config, interactive: true });
    expect(outcome.kind).toBe('finished');
  });

  it('names the finish tool of the agent in the nudge', async () => {
    const llm = scriptedLlm([{ text: 'a' }, { text: 'b' }, { text: 'c' }]);
    const { deps, events } = harness(llm);
    await runAgent(deps, { ...config, finishTool: 'report' });
    const nudge = events.find((event) => event.type === 'user');
    expect(nudge?.type === 'user' && nudge.text).toContain('call the report tool');
  });

  it('yields before the next step when asked to, keeping the last text', async () => {
    const llm = scriptedLlm([
      { text: 'step one', toolCalls: [toolCall('1', 'bash')], stopReason: 'tool_use' },
    ]);
    let checks = 0;
    const { deps, executed } = harness(llm, { shouldYield: async () => (checks += 1) > 1 });
    expect(await runAgent(deps, config)).toEqual({
      kind: 'yielded',
      steps: 1,
      lastText: 'step one',
    });
    expect(executed).toEqual(['bash']);
  });

  it('reports LLM failures as an error outcome', async () => {
    const { deps } = harness(scriptedLlm([]));
    const outcome = await runAgent(deps, config);
    expect(outcome.kind).toBe('error');
    expect(outcome.kind === 'error' && outcome.message).toContain('script exhausted');
  });

  describe('step budget', () => {
    const budgetTools: ToolExecutor = {
      definitions: () => [
        { name: 'bash', description: 'run', inputSchema: {} },
        { name: 'finish', description: 'end', inputSchema: {} },
      ],
      async execute(call) {
        if (call.name === 'finish') {
          return { output: 'ok', isError: false, finish: { success: true, summary: 'done' } };
        }
        return { output: 'ran', isError: false };
      },
    };
    const bash = (id: string): Partial<LlmResponse> => ({
      toolCalls: [toolCall(id, 'bash')],
      stopReason: 'tool_use',
    });

    it('tells the agent to wrap up and offers only the finish tool on the last step', async () => {
      const llm = scriptedLlm([
        bash('1'),
        bash('2'),
        bash('3'),
        bash('4'),
        { toolCalls: [toolCall('5', 'finish')], stopReason: 'tool_use' },
      ]);
      const { deps } = harness(llm, { tools: budgetTools });
      const outcome = await runAgent(deps, { ...config, maxSteps: 5, wrapUpSteps: 3 });
      expect(outcome.kind).toBe('finished');

      const toolsOf = (index: number) => llm.requests[index]?.tools.map((tool) => tool.name);
      expect(toolsOf(0)).toEqual(['bash', 'finish']);
      expect(toolsOf(3)).toEqual(['bash', 'finish']);
      expect(toolsOf(4)).toEqual(['finish']);

      const userTexts = (index: number) =>
        (llm.requests[index]?.messages ?? []).flatMap((message) =>
          message.role === 'user' ? [message.text] : [],
        );
      expect(userTexts(1).some((text) => text.includes('3 steps are left'))).toBe(false);
      expect(userTexts(2).some((text) => text.includes('3 steps are left'))).toBe(true);
      expect(userTexts(3).filter((text) => text.includes('steps are left'))).toHaveLength(1);
      expect(userTexts(4).some((text) => text.includes('last step'))).toBe(true);
    });

    it('does nothing unless the budget is requested', async () => {
      const llm = scriptedLlm([
        bash('1'),
        bash('2'),
        { toolCalls: [toolCall('3', 'finish')], stopReason: 'tool_use' },
      ]);
      const { deps } = harness(llm, { tools: budgetTools });
      await runAgent(deps, { ...config, maxSteps: 3 });
      expect(llm.requests.every((request) => request.tools.length === 2)).toBe(true);
      expect(
        llm.requests
          .flatMap((request) => request.messages)
          .some((message) => message.role === 'user' && message.text.includes('Budget')),
      ).toBe(false);
    });

    it('keeps all tools when the finish tool is not among them', async () => {
      const llm = scriptedLlm([bash('1'), bash('2')]);
      const { deps } = harness(llm, {
        tools: {
          ...budgetTools,
          definitions: () => [{ name: 'bash', description: 'run', inputSchema: {} }],
        },
      });
      const outcome = await runAgent(deps, { ...config, maxSteps: 2, wrapUpSteps: 1 });
      expect(outcome).toEqual({ kind: 'max_steps' });
      expect(llm.requests[1]?.tools.map((tool) => tool.name)).toEqual(['bash']);
    });
  });
});
