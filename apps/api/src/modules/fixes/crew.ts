import type { RunEvent } from '@openfix/shared';
import type { LlmClient } from '../llm/types';
import type { SandboxRuntime } from '../sandbox/sandbox.runtime';
import type { SkillReader } from '../skills/skill';
import { runAgent, type AgentOutcome } from './agent-loop';
import { eventsToMessages } from './conversation';
import type { DockerTesting } from './docker-tools';
import { createCoordinatorTools, createWorkerTools } from './tools';

export const COORDINATOR_AUTHOR = 'coordinator';

export interface CrewDeps {
  llm: LlmClient;
  runtime: SandboxRuntime;
  sandbox: string;
  baseSha: string;
  commandTimeoutSeconds: number;
  /** Skill catalog for this turn; without it the agents get no `read_skill` tool. */
  skills?: SkillReader | undefined;
  /** Docker build/run for the worker; without it the worker has no Docker tools. */
  docker?: DockerTesting | undefined;
  emit(event: RunEvent): Promise<void>;
  /** Loads every event of the run, used to rebuild the worker's memory for each delegation. */
  loadEvents(): Promise<RunEvent[]>;
  /** Operator messages the coordinator has not seen yet; marks them as seen. */
  pullOperatorMessages(): Promise<string[]>;
  /** True while an operator message waits for the coordinator; does not mark it as seen. */
  hasPendingOperatorMessage(): Promise<boolean>;
  isCancelled(): Promise<boolean>;
}

export interface CrewConfig {
  coordinatorSystem: string;
  workerSystem: string;
  coordinatorHistory: RunEvent[];
  maxSteps: number;
  maxTokens: number;
  temperature: number;
  maxContextChars: number;
  /** The operator is around: a plain reply of the coordinator ends the turn and waits for them. */
  interactive: boolean;
}

export interface CrewOutcome {
  outcome: AgentOutcome;
  /** The worker ran during this turn, so the sandbox may have changed. */
  delegated: boolean;
}

export function describeWorkerOutcome(outcome: AgentOutcome): { output: string; isError: boolean } {
  switch (outcome.kind) {
    case 'finished':
      return {
        output: `Worker report (${outcome.success ? 'success' : 'failed'}):\n${outcome.summary}`,
        isError: !outcome.success,
      };
    case 'yielded':
      return {
        output:
          'The worker was paused because the operator wrote a message. The work done so far is in the sandbox (check it with show_changes). Answer the operator first, then delegate what is left.',
        isError: false,
      };
    case 'cancelled':
      return { output: 'The run was cancelled.', isError: true };
    case 'max_steps':
      return {
        output:
          'The worker used up its step limit without reporting. Check the state with show_changes and delegate a smaller follow-up task.',
        isError: true,
      };
    case 'replied':
      return {
        output: `The worker answered without a report: ${outcome.text}`,
        isError: true,
      };
    case 'error':
      return { output: `The worker failed: ${outcome.message}`, isError: true };
  }
}

/**
 * One turn of the crew: the coordinator talks to the operator and delegates execution; the worker
 * only ever receives tasks from the coordinator and answers with a report.
 */
export async function runCrew(deps: CrewDeps, config: CrewConfig): Promise<CrewOutcome> {
  let delegated = false;

  const delegate = async (task: string): Promise<{ output: string; isError: boolean }> => {
    delegated = true;
    await deps.emit({ type: 'user', text: task, author: COORDINATOR_AUTHOR, agent: 'worker' });
    const outcome = await runAgent(
      {
        agent: 'worker',
        llm: deps.llm,
        tools: createWorkerTools({
          runtime: deps.runtime,
          sandbox: deps.sandbox,
          commandTimeoutSeconds: deps.commandTimeoutSeconds,
          skills: deps.skills,
          docker: deps.docker,
        }),
        emit: deps.emit,
        pullUserMessages: async () => [],
        isCancelled: deps.isCancelled,
        shouldYield: deps.hasPendingOperatorMessage,
      },
      {
        system: config.workerSystem,
        history: eventsToMessages(await deps.loadEvents(), 'worker'),
        maxSteps: config.maxSteps,
        maxTokens: config.maxTokens,
        temperature: config.temperature,
        maxContextChars: config.maxContextChars,
        finishTool: 'report',
      },
    );
    return describeWorkerOutcome(outcome);
  };

  const outcome = await runAgent(
    {
      agent: 'coordinator',
      llm: deps.llm,
      tools: createCoordinatorTools({
        runtime: deps.runtime,
        sandbox: deps.sandbox,
        baseSha: deps.baseSha,
        skills: deps.skills,
        delegate,
      }),
      emit: deps.emit,
      pullUserMessages: deps.pullOperatorMessages,
      isCancelled: deps.isCancelled,
    },
    {
      system: config.coordinatorSystem,
      history: eventsToMessages(config.coordinatorHistory, 'coordinator'),
      maxSteps: config.maxSteps,
      maxTokens: config.maxTokens,
      temperature: config.temperature,
      maxContextChars: config.maxContextChars,
      interactive: config.interactive,
      finishTool: 'finish',
    },
  );
  return { outcome, delegated };
}
