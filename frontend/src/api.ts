export type ApiResult = { status: number; data: unknown; retryAfter: number | null }

export type Api = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown) => Promise<ApiResult>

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
  const request = (path: string, init?: RequestInit) =>
    fetchFn(path, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  const refreshCsrfToken = () => request('/sanctum/csrf-cookie')

  const send = (method: string, path: string, body: unknown) => {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const token = csrfToken()
    if (method !== 'GET' && token) headers['X-XSRF-TOKEN'] = token
    return request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  }

  return async (method, path, body) => {
    if (method !== 'GET' && !csrfToken()) await refreshCsrfToken()

    let response = await send(method, path, body)
    if (response.status === CSRF_EXPIRED) {
      await refreshCsrfToken()
      response = await send(method, path, body)
    }

    return {
      status: response.status,
      data: await response.json().catch(() => null),
      retryAfter: Number(response.headers.get('Retry-After')) || null,
    }
  }
}
