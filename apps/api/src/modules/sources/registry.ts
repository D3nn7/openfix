import type { SourceType } from '@openfix/shared';
import { AppError } from '../../platform/errors';
import type { FetchFn } from '../../platform/http/request';
import { CoolifyClient } from './coolify/coolify.client';
import { CoolifySource } from './coolify/coolify.source';
import type { IssueSource, SourceCredentials } from './source';

export interface SourceFactoryDeps {
  fetch: FetchFn;
  githubHost: string;
}

export type SourceFactory = (
  credentials: SourceCredentials,
  deps: SourceFactoryDeps,
) => IssueSource;

const factories: Partial<Record<SourceType, SourceFactory>> = {
  coolify: (credentials, deps) =>
    new CoolifySource(
      new CoolifyClient({
        baseUrl: credentials.baseUrl,
        token: credentials.token,
        fetch: deps.fetch,
      }),
      deps.githubHost,
    ),
};

export class SourceRegistry {
  constructor(
    private readonly deps: SourceFactoryDeps,
    private readonly overrides: Partial<Record<SourceType, SourceFactory>> = {},
  ) {}

  create(type: SourceType, credentials: SourceCredentials): IssueSource {
    const factory = this.overrides[type] ?? factories[type];
    if (!factory)
      throw new AppError('source_unavailable', `Source type "${type}" is not available yet`, 400);
    return factory(credentials, this.deps);
  }
}
