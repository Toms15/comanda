export type ApiResult = { status: number; data: unknown; retryAfter: number | null }

/** With a signal, the caller decides when to give up; otherwise there is a time limit. */
export type Api = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) => Promise<ApiResult>

const CSRF_EXPIRED = 419

/** Same-origin client: resolves with any HTTP status and rejects only when the server is unreachable or too slow. */
export function createApi(
  fetchFn: typeof fetch = (...args) => fetch(...args),
  readCookies: () => string = () => document.cookie,
  timeoutMs = 15_000,
): Api {
  const csrfToken = () => {
    const match = /(?:^|; )XSRF-TOKEN=([^;]*)/.exec(readCookies())
    return match?.[1] ? decodeURIComponent(match[1]) : null
  }
  // Without a limit, a hotspot that has lost its signal would leave a request pending for minutes.
  const request = (path: string, signal?: AbortSignal, init?: RequestInit) =>
    fetchFn(path, { ...init, signal: signal ?? AbortSignal.timeout(timeoutMs) })
  const refreshCsrfToken = (signal?: AbortSignal) => request('/sanctum/csrf-cookie', signal)

  const send = (method: string, path: string, body: unknown, signal?: AbortSignal) => {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const token = csrfToken()
    if (method !== 'GET' && token) headers['X-XSRF-TOKEN'] = token
    return request(path, signal, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  }

  return async (method, path, body, signal) => {
    if (method !== 'GET' && !csrfToken()) await refreshCsrfToken(signal)

    let response = await send(method, path, body, signal)
    if (response.status === CSRF_EXPIRED) {
      await refreshCsrfToken(signal)
      response = await send(method, path, body, signal)
    }

    return {
      status: response.status,
      data: await response.json().catch(() => null),
      retryAfter: Number(response.headers.get('Retry-After')) || null,
    }
  }
}
