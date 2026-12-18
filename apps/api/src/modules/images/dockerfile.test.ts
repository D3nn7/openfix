import { describe, expect, it } from 'vitest';
import { isFromRegistry, parseDockerfile, registryOf } from './dockerfile';

describe('parseDockerfile', () => {
  it('reads a multi-stage build and marks the base of the last stage', () => {
    const parsed = parseDockerfile(`
# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
RUN npm ci
FROM --platform=linux/amd64 dhi.io/node:22 AS runtime
COPY --from=build /app /app
`);
    expect(parsed.images).toEqual([
      { ref: 'node:22-bookworm-slim', stage: 'build', final: false },
      { ref: 'dhi.io/node:22', stage: 'runtime', final: true },
    ]);
    expect(parsed.unresolved).toBe(false);
  });

  it('follows a stage that builds on an earlier stage', () => {
    const parsed = parseDockerfile('FROM node:22 AS base\nFROM base AS deps\nFROM deps\n');
    expect(parsed.images).toEqual([{ ref: 'node:22', stage: 'base', final: true }]);
  });

  it('resolves build arguments declared before the first FROM', () => {
    const parsed = parseDockerfile(
      'ARG REGISTRY=dhi.io\nARG TAG\nFROM ${REGISTRY}/python:${TAG:-3.13}\n',
    );
    expect(parsed.images).toEqual([{ ref: 'dhi.io/python:3.13', stage: null, final: true }]);
  });

  it('reports an argument without a value instead of guessing', () => {
    const parsed = parseDockerfile('ARG BASE\nFROM $BASE\n');
    expect(parsed.images).toEqual([]);
    expect(parsed.unresolved).toBe(true);
  });

  it('ignores scratch, comments, continuation lines and keyword case', () => {
    const parsed = parseDockerfile(
      '# FROM ignored:1\nfrom golang:1.24 as build\nRUN go build \\\n  -o /app\nFROM scratch\nCOPY --from=build /app /app\n',
    );
    expect(parsed.images).toEqual([{ ref: 'golang:1.24', stage: 'build', final: false }]);
  });

  it('handles an empty file', () => {
    expect(parseDockerfile('')).toEqual({ images: [], unresolved: false });
  });
});

describe('registry helpers', () => {
  it('tells the registry host apart from a namespace', () => {
    expect(registryOf('node:22')).toBe('docker.io');
    expect(registryOf('library/node:22')).toBe('docker.io');
    expect(registryOf('dhi.io/node:22')).toBe('dhi.io');
    expect(registryOf('localhost:5000/app')).toBe('localhost:5000');
    expect(registryOf('GHCR.io/org/app')).toBe('ghcr.io');
  });

  it('compares against the configured registry only', () => {
    expect(isFromRegistry('dhi.io/node:22', 'dhi.io')).toBe(true);
    expect(isFromRegistry('dhi.io/node:22', 'cgr.dev')).toBe(false);
    expect(isFromRegistry('node:22', 'dhi.io')).toBe(false);
    expect(isFromRegistry('docker.io/library/node:22', 'docker.io')).toBe(true);
  });
});
