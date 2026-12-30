/** Echo as this plugin meets it: its app API, holding messages by key as the real one does. */
export const ECHO = 'https://echo.example.com'
export const KEY = 'echoapp_test_key_0123456789'

export interface Posted {
  channel?: string
  key?: string
  text?: string
  card?: Record<string, unknown>
}

export function fakeEcho() {
  const state = {
    status: 200,
    channels: [
      { id: 'c1', name: 'deals' },
      { id: 'c2', name: 'general' },
    ],
    /** What each key holds now. */
    held: new Map<string, Posted>(),
    posts: [] as Posted[],
    keys: [] as (string | null)[],
  }
  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.origin !== ECHO) throw new Error(`nobody answers at ${url.origin}`)
    const key = new Headers(init?.headers).get('authorization')
    state.keys.push(key)
    if (state.status !== 200) return Response.json({ error: 'no' }, { status: state.status })
    if (key !== `Bearer ${KEY}`) {
      return Response.json({ error: 'no', code: 'app_key_refused' }, { status: 401 })
    }
    const path = url.pathname.replace('/api/hooks/messaging/apps/v1', '')
    if (path === '/me') {
      return Response.json({
        workspace: { name: 'Acme' },
        app: { id: 'a1', name: 'CRM', mayNotify: false },
        channels: state.channels,
      })
    }
    const post = JSON.parse(String(init?.body)) as Posted
    if (!state.channels.some(c => c.name === post.channel)) {
      return Response.json({ error: 'no', code: 'channel_refused' }, { status: 403 })
    }
    const created = !(post.key && state.held.has(post.key))
    if (post.key) state.held.set(post.key, post)
    state.posts.push(post)
    return Response.json({ id: 'm1', url: `${ECHO}/m1`, created, notified: false })
  }
  return { ...{ state }, fetch: answer }
}
