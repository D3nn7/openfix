import { HttpError, requestJson, type FetchFn } from '../../platform/http/request';

export type AppriseType = 'info' | 'success' | 'warning' | 'failure';

export interface AppriseMessage {
  urls: string[];
  title: string;
  body: string;
  type: AppriseType;
}

export interface AppriseResult {
  ok: boolean;
  message: string;
}

export interface NotificationTransport {
  send(message: AppriseMessage): Promise<AppriseResult>;
  health(): Promise<AppriseResult>;
}

export class AppriseClient implements NotificationTransport {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: FetchFn,
  ) {}

  async send(message: AppriseMessage): Promise<AppriseResult> {
    try {
      await requestJson({
        fetch: this.fetchFn,
        url: `${this.baseUrl.replace(/\/+$/, '')}/notify`,
        method: 'POST',
        body: {
          urls: message.urls.join(','),
          title: message.title,
          body: message.body,
          type: message.type,
          format: 'text',
        },
        timeoutMs: 20_000,
        retries: 1,
      });
      return { ok: true, message: 'Delivered' };
    } catch (error) {
      if (error instanceof HttpError) {
        const detail =
          error.status === 424 ? 'Apprise could not deliver to the target' : error.message;
        return {
          ok: false,
          message: `${detail}${error.body ? `: ${error.body.slice(0, 200)}` : ''}`,
        };
      }
      return { ok: false, message: describeFailure(error, this.baseUrl) };
    }
  }

  async health(): Promise<AppriseResult> {
    try {
      await requestJson({
        fetch: this.fetchFn,
        url: `${this.baseUrl.replace(/\/+$/, '')}/status`,
        timeoutMs: 5000,
      });
      return { ok: true, message: 'Apprise API reachable' };
    } catch (error) {
      return { ok: false, message: describeFailure(error, this.baseUrl) };
    }
  }
}

function describeFailure(error: unknown, baseUrl: string): string {
  if (error instanceof HttpError) return error.message;
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : null;
  const code = (cause as (Error & { code?: string }) | null)?.code;
  if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT')
    return `Apprise is not reachable at ${baseUrl}`;
  return error instanceof Error ? error.message : String(error);
}
