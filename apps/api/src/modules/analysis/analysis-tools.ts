import { MAX_VERDICTS, analysisVerdictSchema, type AnalysisVerdict } from '@openfix/shared';
import { z } from 'zod';
import {
  READ_SKILL_DEFINITION,
  buildExecutor,
  byName,
  createBashHandler,
  createFileHandlers,
  createReadSkill,
  type ToolContext,
  type ToolExecutor,
} from '../fixes/tools';
import type { ToolDefinition } from '../llm/types';

const concludeInput = z.object({
  summary: z.string().trim().min(1).max(4000),
  findings: z.array(analysisVerdictSchema).max(MAX_VERDICTS),
});

const CONCLUDE_DEFINITION: ToolDefinition = {
  name: 'conclude',
  description:
    'Deliver the result of the analysis. Call exactly once, after you looked at every finding. The platform stores the verdicts and the summary; nothing in the repository changes.',
  inputSchema: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description:
          'Three to six plain sentences for the operator: what can be fixed, what cannot and why, what would unblock it. No lists of every finding.',
      },
      findings: {
        type: 'array',
        description: 'One entry per finding of the task.',
        items: {
          type: 'object',
          properties: {
            finding: { type: 'integer', description: 'Number of the finding in the task.' },
            verdict: {
              type: 'string',
              enum: ['fixable', 'blocked'],
              description:
                'fixable: a small, safe change exists. blocked: it cannot be fixed safely in this repository.',
            },
            reason: {
              type: 'string',
              description: 'Why, in one or two concrete sentences (package, parent, version).',
            },
            plan: {
              type: 'string',
              description:
                'For fixable findings: the change, e.g. "bump lodash 4.17.20 to 4.17.21 in package.json".',
            },
          },
          required: ['finding', 'verdict', 'reason'],
        },
      },
    },
    required: ['summary', 'findings'],
  },
};

export interface AnalysisConclusion {
  summary: string;
  verdicts: AnalysisVerdict[];
}

/**
 * Tools of the analysis agent: it can read, list and run commands in the throw-away sandbox, but
 * it has no way to change the repository. Whatever it edits there is discarded with the sandbox.
 */
export function createAnalysisTools(
  context: Pick<ToolContext, 'runtime' | 'sandbox' | 'commandTimeoutSeconds' | 'skills'>,
  onConclude: (conclusion: AnalysisConclusion) => void,
): ToolExecutor {
  const files = createFileHandlers(context);
  const definitions = [
    byName('bash'),
    byName('read_file'),
    byName('list_files'),
    ...(context.skills ? [READ_SKILL_DEFINITION] : []),
    CONCLUDE_DEFINITION,
  ];
  return buildExecutor(definitions, {
    bash: createBashHandler(context),
    read_file: files.readFile,
    list_files: files.listFiles,
    ...(context.skills ? { read_skill: createReadSkill(context.skills) } : {}),
    conclude: async (raw) => {
      const input = concludeInput.parse(raw);
      onConclude({ summary: input.summary, verdicts: input.findings });
      return {
        output: 'Analysis delivered.',
        isError: false,
        finish: { success: true, summary: input.summary },
      };
    },
  });
}
