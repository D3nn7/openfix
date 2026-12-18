import type { FetchFn } from '../platform/http/request';

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export type RouteResult =
  | unknown
  | Response
  | ((request: RecordedRequest) => unknown | Response | Promise<unknown | Response>);

export interface FakeFetch {
  fetch: FetchFn;
  requests: RecordedRequest[];
  set(routePath: string, result: RouteResult): void;
}

export function createFakeFetch(initial: Record<string, RouteResult> = {}): FakeFetch {
  const routes = new Map<string, RouteResult>(Object.entries(initial));
  const requests: RecordedRequest[] = [];

  const fetchFn: FetchFn = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    let body: unknown = undefined;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const method = (init?.method ?? 'GET').toUpperCase();
    const recorded: RecordedRequest = { url: url.toString(), method, headers, body };
    requests.push(recorded);

    const key = `${method} ${url.pathname}`;
    const keyWithQuery = `${method} ${url.pathname}${url.search}`;
    const route = routes.get(keyWithQuery) ?? routes.get(key) ?? routes.get(url.pathname);
    if (route === undefined) {
      return new Response(JSON.stringify({ message: `no fake route for ${key}` }), { status: 404 });
    }
    const resolved =
      typeof route === 'function'
        ? await (route as (request: RecordedRequest) => unknown)(recorded)
        : route;
    if (resolved instanceof Response) return resolved;
    if (typeof resolved === 'string') return new Response(resolved, { status: 200 });
    return new Response(JSON.stringify(resolved), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  return {
    fetch: fetchFn,
    requests,
    set(routePath, result) {
      routes.set(routePath, result);
    },
  };
}

export const status = (code: number, body: unknown = {}): Response =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'content-type': 'application/json' },
  });
