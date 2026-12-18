export type FetchFn = typeof fetch;

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface RequestOptions {
  fetch: FetchFn;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface JsonResponse<T> {
  status: number;
  json: T;
  headers: Headers;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function requestJson<T = unknown>(options: RequestOptions): Promise<JsonResponse<T>> {
  const retries = options.retries ?? 0;
  const sleep = options.sleep ?? defaultSleep;
  let attempt = 0;
  for (;;) {
    try {
      return await requestOnce<T>(options);
    } catch (error) {
      const retryable = isRetryable(error);
      if (!retryable || attempt >= retries || options.signal?.aborted) throw error;
      const hinted = error instanceof HttpError ? error.retryAfterMs : undefined;
      await sleep(Math.min(hinted ?? 500 * 2 ** attempt, 30_000));
      attempt += 1;
    }
  }
}

async function requestOnce<T>(options: RequestOptions): Promise<JsonResponse<T>> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 30_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
  const init: RequestInit = { method: options.method ?? 'GET', headers, signal };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const response = await options.fetch(options.url, init);
  const text = await response.text();
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('retry-after'));
    throw new HttpError(
      `HTTP ${response.status} from ${new URL(options.url).host}`,
      response.status,
      text.slice(0, 2000),
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
    );
  }
  if (!text) return { status: response.status, json: undefined as T, headers: response.headers };
  try {
    return { status: response.status, json: JSON.parse(text) as T, headers: response.headers };
  } catch {
    return { status: response.status, json: text as T, headers: response.headers };
  }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) return error.status === 429 || error.status >= 500;
  return (
    error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
  );
}
