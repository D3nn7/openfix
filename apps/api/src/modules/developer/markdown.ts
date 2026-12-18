import {
  agentOf,
  type AnalysisExport,
  type Diagnostics,
  type RunEvent,
  type RunExport,
} from '@openfix/shared';

const RESULT_CHARS = 2000;
const INPUT_CHARS = 600;

/** A code fence that cannot be closed by anything inside `text`. */
function fenced(text: string, language = ''): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}

const cut = (text: string, length: number): string =>
  text.length > length
    ? `${text.slice(0, length)}\n… [${text.length - length} more characters, see the JSON export]`
    : text;

const minutes = (seconds: number | null): string =>
  seconds === null ? '–' : seconds < 90 ? `${seconds}s` : `${Math.round(seconds / 60)} min`;

function diagnosticsSection(diagnostics: Diagnostics): string {
  const lines = ['## Diagnostics', ''];
  lines.push(`- Duration: ${minutes(diagnostics.durationSeconds)}`);
  const steps = Object.entries(diagnostics.steps).map(([agent, count]) => `${agent} ${count}`);
  lines.push(`- Steps: ${steps.length > 0 ? steps.join(', ') : '–'}`);
  lines.push(`- Tokens: ${diagnostics.tokens.input} in, ${diagnostics.tokens.output} out`);
  const tools = Object.entries(diagnostics.toolCalls.byName)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => {
      const errors = diagnostics.toolCalls.errorsByName[name] ?? 0;
      return errors > 0 ? `${name} ${count} (${errors} failed)` : `${name} ${count}`;
    });
  lines.push(
    `- Tool calls: ${diagnostics.toolCalls.total} total, ${diagnostics.toolCalls.errors} failed${tools.length > 0 ? ` — ${tools.join(', ')}` : ''}`,
  );
  if (diagnostics.delegations > 0)
    lines.push(`- Delegations to the worker: ${diagnostics.delegations}`);
  if (diagnostics.operatorMessages > 0)
    lines.push(`- Messages from the operator: ${diagnostics.operatorMessages}`);
  lines.push('');
  if (diagnostics.flags.length > 0) {
    lines.push('Flags:', '');
    for (const flag of diagnostics.flags) {
      lines.push(
        `- **${flag.severity === 'warn' ? 'warn' : 'info'}** \`${flag.code}\`: ${flag.message}`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}

function renderEvent(event: RunEvent, index: number): string {
  const agent = agentOf(event);
  const who = agent ? ` · ${agent}` : '';
  switch (event.type) {
    case 'assistant':
      return `### ${index}${who} · says\n\n${event.text}\n`;
    case 'user':
      return `### ${index}${who} · message from ${event.author}\n\n${fenced(cut(event.text, RESULT_CHARS * 2))}\n`;
    case 'tool_call':
      return `### ${index}${who} · calls \`${event.name}\`\n\n${fenced(cut(JSON.stringify(event.input, null, 2), INPUT_CHARS), 'json')}\n`;
    case 'tool_result':
      return `### ${index}${who} · ${event.isError ? 'tool error' : 'tool result'}\n\n${fenced(cut(event.output, RESULT_CHARS))}\n`;
    case 'status':
      return `### ${index} · status ${event.status}${event.message ? `: ${event.message}` : ''}\n`;
    case 'note':
      return `### ${index} · note\n\n${event.text}\n`;
    case 'error':
      return `### ${index} · error\n\n${event.message}\n`;
    case 'readiness':
      return `### ${index} · readiness report (${event.items.length} items)\n`;
    case 'usage':
      return '';
  }
}

function transcript(events: readonly RunEvent[]): string {
  if (events.length === 0) return '_No transcript was kept._\n';
  return events
    .map((event, index) => renderEvent(event, index + 1))
    .filter(Boolean)
    .join('\n');
}

function promptsSection(prompts: Record<string, string>): string {
  return Object.entries(prompts)
    .map(([agent, text]) => `### ${agent}\n\n${fenced(text)}\n`)
    .join('\n');
}

export function renderRunMarkdown(bundle: RunExport): string {
  const { run } = bundle;
  const out: string[] = [
    `# Run ${run.id.slice(0, 8)} · ${bundle.resource.name} · ${run.status}`,
    '',
    `OpenFix ${bundle.openfixVersion} · exported ${bundle.generatedAt} · credentials redacted`,
    '',
    '## Result',
    '',
    `- Repository: ${bundle.resource.repoFullName ?? '–'} (${run.baseBranch} → ${run.workBranch})`,
    `- Trigger: ${run.trigger}`,
    `- Pull request: ${run.prUrl ?? '–'}`,
    `- Tokens: ${run.usage.inputTokens} in, ${run.usage.outputTokens} out`,
  ];
  if (run.summary) out.push('', run.summary);
  if (run.error) out.push('', `Error: ${run.error}`);
  out.push('', diagnosticsSection(bundle.diagnostics));

  out.push('## Findings', '');
  for (const finding of bundle.findings) {
    const state = finding.fixability.state;
    const reason = finding.fixability.reason ? ` — ${finding.fixability.reason}` : '';
    out.push(`- [${finding.severity}] ${finding.title} (${state}${reason})`);
  }
  out.push('');

  if (bundle.analysis) {
    out.push(
      '## Pre-analysis before the run',
      '',
      `${bundle.analysis.fixable} fixable, ${bundle.analysis.blocked} blocked.`,
      '',
      bundle.analysis.summary ?? '',
      '',
    );
  }
  if (bundle.verdicts.length > 0) {
    out.push('## What is known about the findings now', '');
    for (const verdict of bundle.verdicts) {
      out.push(
        `- ${verdict.verdict} (${verdict.source}): ${verdict.reason}${verdict.plan ? ` Plan: ${verdict.plan}` : ''}`,
      );
    }
    out.push('');
  }
  if (bundle.readiness.length > 0) {
    out.push('## Readiness report', '');
    for (const item of bundle.readiness)
      out.push(`- ${item.status}: ${item.check}${item.note ? ` — ${item.note}` : ''}`);
    out.push('');
  }
  if (bundle.traces && bundle.traces.length > 0) {
    bundle.traces.forEach((trace, index) => {
      out.push(
        `## Setup of phase ${index + 1}`,
        '',
        `- Model: ${trace.model.provider} ${trace.model.model} (max ${trace.model.maxTokens} tokens, temperature ${trace.model.temperature})`,
        `- Limits: ${trace.limits.maxSteps} steps, ${trace.limits.commandTimeoutSeconds}s per command, Docker testing ${trace.limits.dockerTesting ? 'on' : 'off'}`,
        `- Skills: ${trace.skills.map((skill) => skill.name).join(', ') || '–'}`,
        '',
        '### System prompts',
        '',
        promptsSection(trace.prompts),
      );
    });
  } else {
    out.push(
      '## Setup',
      '',
      '_Developer mode was off when this run started, so prompts and settings were not kept._',
      '',
    );
  }
  out.push('## Transcript', '', transcript(bundle.events.map((record) => record.event)));
  return `${out.join('\n')}\n`;
}

export function renderAnalysisMarkdown(bundle: AnalysisExport): string {
  const { analysis } = bundle;
  const out: string[] = [
    `# Pre-analysis ${analysis.id.slice(0, 8)} · ${bundle.resource.name} · ${analysis.status}`,
    '',
    `OpenFix ${bundle.openfixVersion} · exported ${bundle.generatedAt} · credentials redacted`,
    '',
    '## Result',
    '',
    `- Repository: ${bundle.resource.repoFullName ?? '–'}`,
    `- Trigger: ${analysis.trigger}`,
    `- Findings looked at: ${analysis.findingCount} (${analysis.fixable} fixable, ${analysis.blocked} blocked)`,
  ];
  if (analysis.summary) out.push('', analysis.summary);
  if (analysis.error) out.push('', `Error: ${analysis.error}`);
  out.push('', diagnosticsSection(bundle.diagnostics));
  if (bundle.verdicts.length > 0) {
    out.push('## Verdicts', '');
    for (const verdict of bundle.verdicts) {
      out.push(
        `- ${verdict.verdict}: ${verdict.reason}${verdict.plan ? ` Plan: ${verdict.plan}` : ''}`,
      );
    }
    out.push('');
  }
  if (bundle.trace) {
    const { trace } = bundle.trace;
    out.push(
      '## Setup',
      '',
      `- Model: ${trace.model.provider} ${trace.model.model} (max ${trace.model.maxTokens} tokens, temperature ${trace.model.temperature})`,
      `- Skills: ${trace.skills.map((skill) => skill.name).join(', ') || '–'}`,
      '',
      '### System prompt',
      '',
      promptsSection(trace.prompts),
      '## Transcript',
      '',
      bundle.trace.truncated ? '_The transcript was cut because it got too long._\n' : '',
      transcript(bundle.trace.events),
    );
  } else {
    out.push(
      '## Transcript',
      '',
      '_Developer mode was off while this analysis ran, so no transcript was kept._',
      '',
    );
  }
  return `${out.join('\n')}\n`;
}
