import { describe, expect, test } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createApi } from './api'
import { createAppRouter } from './router'
import { createSession, type Role } from './session'

type Reply = { status: number; body?: unknown; headers?: Record<string, string> }

/** The app wired to a scripted server: each path answers its replies in order, then repeats the last. */
async function openApp(path: string, server: Record<string, Reply[] | 'offline'>) {
  const calls: string[] = []
  const fakeFetch = async (input: string | URL | Request) => {
    const url = String(input)
    calls.push(url)
    const replies = server[url]
    if (replies === 'offline') throw new TypeError('Failed to fetch')
    const reply = replies && (replies.length > 1 ? replies.shift() : replies[0])
    if (!reply) throw new Error(`Unexpected request to ${url}`)
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), reply)
  }
  const session = createSession(createApi(fakeFetch, () => 'XSRF-TOKEN=token'))
  const router = createAppRouter(session, createMemoryHistory())
  await router.push(path)
  return { session, router, calls, currentPath: () => router.currentRoute.value.path }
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
})

describe('login', () => {
  test('opens the area of the role', async () => {
    const app = await openApp('/', { '/api/user': guest, '/api/login': signedIn('operator') })

    expect(await app.session.login('mario', 'segreta')).toBeNull()
    await app.router.push('/')

    expect(app.currentPath()).toBe('/operatore')
  })

  test.each<[string, Reply[] | 'offline', string]>([
    ['wrong credentials', [{ status: 422, body: {} }], 'Nome utente o password non corretti. Controlla e riprova.'],
    ['too many attempts', [{ status: 429, body: {}, headers: { 'Retry-After': '42' } }], 'Troppi tentativi. Riprova tra 42 secondi.'],
    ['no network', 'offline', 'Il server non risponde. Controlla la connessione e riprova.'],
    ['server error', [{ status: 500, body: {} }], 'Il server ha avuto un problema. Riprova tra poco.'],
  ])('explains what to do after %s', async (_case, reply, message) => {
    const app = await openApp('/', { '/api/user': guest, '/api/login': reply })

    expect(await app.session.login('mario', 'errata')).toBe(message)
    expect(app.session.user.value).toBeNull()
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

describe('logout', () => {
  test('goes back to the login page', async () => {
    const app = await openApp('/', { '/api/user': signedIn('cashier'), '/api/logout': [{ status: 204 }] })

    expect(await app.session.logout()).toBeNull()
    await app.router.push('/')

    expect(app.currentPath()).toBe('/accesso')
  })

  test('keeps the user signed in when the server cannot be reached', async () => {
    const app = await openApp('/', { '/api/user': signedIn('cashier'), '/api/logout': 'offline' })

    expect(await app.session.logout()).toBe('Il server non risponde. Controlla la connessione e riprova.')
    expect(app.session.user.value).not.toBeNull()
  })
})
