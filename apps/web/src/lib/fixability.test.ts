import { describe, expect, it } from 'vitest';
import type { Analysis, Finding, ImageCheck } from '@openfix/shared';
import {
  analysisLabel,
  imageSummary,
  isAnalysisRunning,
  isBlocked,
  notFixableReason,
} from './fixability';

const finding = (fixability: Partial<Finding['fixability']>, awaitingFix = false): Finding =>
  ({
    awaitingFix,
    fixability: { state: 'unknown', reason: null, plan: null, source: null, ...fixability },
  }) as Finding;

const analysis = (patch: Partial<Analysis>): Analysis =>
  ({
    status: 'completed',
    findingCount: 3,
    fixable: 2,
    blocked: 1,
    summary: null,
    error: null,
    ...patch,
  }) as Analysis;

describe('not fixable findings', () => {
  it('labels a blocked finding, even when they are not listed apart', () => {
    const blocked = finding({ state: 'blocked', reason: 'peer range forbids 4.17.21' });
    expect(isBlocked(blocked)).toBe(true);
    expect(notFixableReason(blocked)).toBe('Cannot be fixed now');
    expect(notFixableReason(finding({ state: 'blocked' }))).toBe('Cannot be fixed now');
  });

  it('keeps the upstream wording for findings without a fix', () => {
    expect(notFixableReason(finding({ state: 'no_upstream_fix' }, true))).toBe(
      'No upstream fix yet',
    );
  });

  it('leaves fixable and unjudged findings alone', () => {
    expect(notFixableReason(finding({ state: 'fixable', plan: 'Bump it' }))).toBeNull();
    expect(notFixableReason(finding({}))).toBeNull();
  });
});

describe('pre-analysis label', () => {
  it('says what the application list should show', () => {
    expect(analysisLabel(false, analysis({}))).toEqual({ text: 'Off', tone: 'idle' });
    expect(analysisLabel(true, null).text).toBe('Not run yet');
    expect(analysisLabel(true, analysis({ status: 'queued' })).tone).toBe('busy');
    expect(analysisLabel(true, analysis({ status: 'running' })).text).toBe('Analysing');
    expect(analysisLabel(true, analysis({ status: 'failed' })).tone).toBe('error');
    expect(analysisLabel(true, analysis({}))).toEqual({
      text: '2 fixable · 1 blocked',
      tone: 'warn',
    });
    expect(analysisLabel(true, analysis({ blocked: 0 }))).toEqual({
      text: '2 fixable',
      tone: 'ok',
    });
    expect(analysisLabel(true, analysis({ blocked: 0, fixable: 0 })).text).toBe('Nothing to fix');
  });

  it('follows queued and running analyses', () => {
    expect(isAnalysisRunning(analysis({ status: 'queued' }))).toBe(true);
    expect(isAnalysisRunning(analysis({ status: 'running' }))).toBe(true);
    expect(isAnalysisRunning(analysis({}))).toBe(false);
    expect(isAnalysisRunning(null)).toBe(false);
  });
});

describe('image summary', () => {
  const check = (patch: Partial<ImageCheck>): ImageCheck =>
    ({ status: 'hardened', registry: 'dhi.io', note: null, images: [], ...patch }) as ImageCheck;

  it('explains each status in one line', () => {
    expect(imageSummary(check({}))).toBe('Built from dhi.io');
    expect(imageSummary(check({ status: 'partial' }))).toContain('build stage');
    expect(imageSummary(check({ status: 'standard' }))).toBe('Final image is not from dhi.io');
    expect(imageSummary(check({ status: 'unknown', note: 'No Dockerfile found' }))).toBe(
      'No Dockerfile found',
    );
    expect(imageSummary(check({ status: 'unknown' }))).toContain('Could not tell');
  });
});
