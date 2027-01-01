import { describe, expect, test, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createApi } from './api'
import { createAppRouter } from './router'
import { createSession, type Role, type UserStorage } from './session'

type Reply = { status: number; body?: unknown; headers?: Record<string, string>; after?: Promise<unknown> }
type Server = Record<string, Reply[] | 'offline' | 'silent'>

/** Stands for the device's storage: pass the same one twice to reopen the app on the same device. */
function createDevice(remembered: string | null = null): UserStorage {
  let value = remembered
  return {
    getItem: () => value,
    setItem: (_key, next) => void (value = next),
    removeItem: () => void (value = null),
  }
}

/** Starts the app against a scripted server, without waiting for it: each path answers its replies in order, then repeats the last. */
async function startApp(path: string, server: Server, device: UserStorage = createDevice(), timeout?: number) {
  const calls: string[] = []
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    const replies = server[url]
    if (replies === 'offline') throw new TypeError('Failed to fetch')
    if (replies === 'silent') {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    }
    const reply = replies && (replies.length > 1 ? replies.shift() : replies[0])
    if (!reply) throw new Error(`Unexpected request to ${url}`)
    await reply.after
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), reply)
  }
  const session = createSession(createApi(fakeFetch, () => 'XSRF-TOKEN=token', timeout), device)
  const router = createAppRouter(session, createMemoryHistory())
  await router.push(path)
  return { session, router, calls, currentPath: () => router.currentRoute.value.path }
}

/** Starts the app and lets the server say who is signed in. */
async function openApp(path: string, server: Server, device?: UserStorage) {
  const app = await startApp(path, server, device)
  await app.session.check()
  await settled()
  return app
}

/** Waits for the navigation in progress, including an area loaded on demand. */
async function settled() {
  await new Promise((resolve) => setTimeout(resolve))
  await vi.dynamicImportSettled()
}

const signedIn = (role: Role): Reply[] => [{ status: 200, body: { username: 'mario', role } }]
const guest: Reply[] = [{ status: 401, body: {} }]

describe('access by role', () => {
  test.each<[Role, string]>([
    ['cashier', '/cassa'],
    ['operator', '/operatore'],
    ['admin', '/admin'],
  ])('%s always lands on %s', async (role, home) => {
    for (const path of ['/', '/accesso', '/cassa', '/operatore', '/admin', '/sconosciuta']) {
      const app = await openApp(path, { '/api/user': signedIn(role) })
      expect(app.currentPath()).toBe(home)
    }
  })

  test('a guest is sent to the login page', async () => {
    for (const path of ['/', '/cassa', '/operatore', '/admin']) {
      const app = await openApp(path, { '/api/user': guest })
      expect(app.currentPath()).toBe('/accesso')
    }
  })

  test('the QR trial is open to everyone, even without the server', async () => {
    for (const reply of [guest, signedIn('cashier'), signedIn('admin'), 'offline'] as const) {
      const app = await openApp('/prova-qr', { '/api/user': reply })
      expect(app.currentPath()).toBe('/prova-qr')
    }
  })
})

describe('login', () => {
  test('opens the area of the role', async () => {
    const app = await openApp('/', { '/api/user': guest, '/api/login': signedIn('operator') })

    expect(await app.session.login('mario', 'segreta')).toBeNull()
    await settled()

    expect(app.currentPath()).toBe('/operatore')
  })

  test.each<[string, Server[string], string]>([
    ['wrong credentials', [{ status: 422, body: {} }], 'Nome utente o password non corretti. Controlla e riprova.'],
    ['too many attempts', [{ status: 429, body: {}, headers: { 'Retry-After': '42' } }], 'Troppi tentativi. Riprova tra 42 secondi.'],
    ['no network', 'offline', 'Il server non risponde. Controlla la connessione e riprova.'],
    ['a disabled address', [{ status: 403, body: {} }], "Da questo indirizzo non si può accedere. Apri l'app dal suo indirizzo ufficiale."],
    ['server error', [{ status: 500, body: {} }], 'Il server ha avuto un problema. Riprova tra poco.'],
  ])('explains what to do after %s', async (_case, reply, message) => {
    const app = await openApp('/', { '/api/user': guest, '/api/login': reply })

    expect(await app.session.login('mario', 'errata')).toBe(message)
    expect(app.session.user.value).toBeNull()
  })

  test('does not wait forever for a server that never answers', async () => {
    const app = await startApp('/', { '/api/login': 'silent' }, createDevice(), 10)

    expect(await app.session.login('mario', 'segreta')).toBe(
      'Il server non risponde. Controlla la connessione e riprova.',
    )
  })

  test('recovers from an expired CSRF token without the user noticing', async () => {
    const app = await openApp('/', {
      '/api/user': guest,
      '/api/login': [{ status: 419, body: {} }, ...signedIn('cashier')],
      '/sanctum/csrf-cookie': [{ status: 204 }],
    })

    expect(await app.session.login('mario', 'segreta')).toBeNull()
    expect(app.calls).toEqual(['/api/user', '/api/login', '/sanctum/csrf-cookie', '/api/login'])
  })
})

describe('a CSRF token that expires', () => {
  const answers = (...statuses: number[]) => {
    const calls: string[] = []
    const api = createApi(
      async (input) => {
        calls.push(String(input))
        return new Response(null, { status: String(input) === '/sanctum/csrf-cookie' ? 204 : statuses.shift()! })
      },
      () => 'XSRF-TOKEN=token',
    )
    return { calls, send: () => api('POST', '/api/sync', { cursor: 0 }) }
  }

  test('while sending is renewed, and the same request goes again', async () => {
    const { calls, send } = answers(419, 200)
    expect((await send()).status).toBe(200)
    expect(calls).toEqual(['/api/sync', '/sanctum/csrf-cookie', '/api/sync'])
  })

  test('twice in a row is left to the next attempt, which renews it again', async () => {
    const { calls, send } = answers(419, 419, 419, 200)
    expect((await send()).status).toBe(419)
    expect(calls).toHaveLength(3)
    expect((await send()).status).toBe(200)
  })

  test('with the session too, tells that the session is over', async () => {
    expect((await answers(419, 401).send()).status).toBe(401)
  })

  test('twice in a row at the login says to try again, and nobody is signed in', async () => {
    const app = await startApp('/', { '/api/login': [{ status: 419 }], '/sanctum/csrf-cookie': [{ status: 204 }] })
    expect(await app.session.login('mario', 'segreta')).toBe('Il server ha avuto un problema. Riprova tra poco.')
    expect(app.session.user.value).toBeNull()
  })
})

describe('remembered user', () => {
  /** A device where the cashier has already signed in once. */
  async function usedDevice() {
    const device = createDevice()
    const app = await openApp('/', { '/api/user': guest, '/api/login': signedIn('cashier') }, device)
    await app.session.login('mario', 'segreta')
    return device
  }

  test('opens the app at once, without waiting for the server', async () => {
    const app = await startApp('/', { '/api/user': 'silent' }, await usedDevice())
    void app.session.check()

    expect(app.currentPath()).toBe('/cassa')
    expect(app.session.user.value).toEqual({ username: 'mario', role: 'cashier' })
  })

  test.each<[string, Server[string]]>([
    ['the network is down', 'offline'],
    ['the server is broken', [{ status: 500, body: {} }]],
    ['the server is under maintenance', [{ status: 503 }]],
    ['a hotspot page answers instead of the server', [{ status: 200 }]],
  ])('is kept when %s', async (_case, reply) => {
    const device = await usedDevice()

    for (let opening = 1; opening <= 2; opening++) {
      const app = await openApp('/', { '/api/user': reply }, device)
      expect(app.currentPath()).toBe('/cassa')
    }
  })

  test('is asked to sign in again once the session has expired', async () => {
    const device = await usedDevice()

    const app = await openApp('/', { '/api/user': guest }, device)
    expect(app.currentPath()).toBe('/accesso')

    const reopened = await openApp('/', { '/api/user': 'offline' }, device)
    expect(reopened.currentPath()).toBe('/accesso')
  })

  test('is forgotten after logging out', async () => {
    const device = await usedDevice()
    const app = await openApp('/', { '/api/user': signedIn('cashier'), '/api/logout': [{ status: 204 }] }, device)
    await app.session.logout()

    const reopened = await openApp('/', { '/api/user': 'offline' }, device)
    expect(reopened.currentPath()).toBe('/accesso')
  })

  test('follows the server when the account has changed role', async () => {
    const app = await openApp('/', { '/api/user': signedIn('operator') }, await usedDevice())

    expect(app.currentPath()).toBe('/operatore')
  })

  test('does not come back when a slow check ends after logging out', async () => {
    let answerCheck = () => {}
    const slow: Reply[] = signedIn('cashier').map((reply) => ({
      ...reply,
      after: new Promise<void>((resolve) => (answerCheck = resolve)),
    }))
    const app = await startApp('/', { '/api/user': slow, '/api/logout': [{ status: 204 }] }, await usedDevice())

    const check = app.session.check()
    await app.session.logout()
    answerCheck()
    await check
    await settled()

    expect(app.currentPath()).toBe('/accesso')
  })

  test.each(['non json', 'null', '{"username":"mario","role":"boss"}'])(
    'is ignored when the device holds %s',
    async (remembered) => {
      const app = await openApp('/', { '/api/user': 'offline' }, createDevice(remembered))

      expect(app.currentPath()).toBe('/accesso')
    },
  )

  test('is not required: login works when the device refuses to store data', async () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    const app = await openApp(
      '/',
      { '/api/user': guest, '/api/login': signedIn('cashier') },
      { getItem: refuse, setItem: refuse, removeItem: refuse },
    )

    expect(await app.session.login('mario', 'segreta')).toBeNull()
    await settled()
    expect(app.currentPath()).toBe('/cassa')
  })
})

describe('logout', () => {
  test('goes back to the login page', async () => {
    const app = await openApp('/', { '/api/user': signedIn('cashier'), '/api/logout': [{ status: 204 }] })

    expect(await app.session.logout()).toBeNull()
    await settled()

    expect(app.currentPath()).toBe('/accesso')
  })

  test('keeps the user signed in when the server cannot be reached', async () => {
    const app = await openApp('/', { '/api/user': signedIn('cashier'), '/api/logout': 'offline' })

    expect(await app.session.logout()).toBe('Il server non risponde. Controlla la connessione e riprova.')
    expect(app.session.user.value).not.toBeNull()
  })
})
