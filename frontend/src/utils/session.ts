import type { Actor, DemoSession, Identity, Rider } from '../types/session'

const key = 'tomato.demo.v1'
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

export function actorFor(session: DemoSession, identity: Identity): Actor {
  if (identity === 'rider1') return session.riders[0]
  if (identity === 'rider2') return session.riders[1]
  return session[identity]
}

export const deadline = (session: DemoSession) => Math.floor(Date.parse(session.expires_at) / 1000) * 1000

// Structural checks only. The backend verifies signatures, membership and permissions.
export function isSession(value: unknown): value is DemoSession {
  const s = value as DemoSession
  if (!s || typeof s.session_id !== 'string' || !uuid.test(s.session_id)
    || typeof s.expires_at !== 'string' || !Number.isFinite(deadline(s))
    || !Array.isArray(s.riders) || s.riders.length !== 2) return false
  const actors = [s.customer, s.restaurant, ...s.riders, s.demo_admin]
  const roles = ['customer', 'restaurant', 'rider', 'rider', 'demo_admin']
  const ids = new Set<string>()
  return actors.every((actor, index) => {
    if (!actor || typeof actor.id !== 'string' || !uuid.test(actor.id) || ids.has(actor.id)
      || typeof actor.token !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(actor.token)) return false
    ids.add(actor.id)
    try {
      const payload = actor.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
      const claims = JSON.parse(atob(payload))
      return claims.role === roles[index] && claims.sub === actor.id
        && claims.demo_session_id === s.session_id && claims.exp === deadline(s) / 1000
    } catch { return false }
  })
}

export function restore() {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return { status: 'idle' } as const
    const { session, rider } = JSON.parse(raw)
    if (isSession(session) && (rider === 0 || rider === 1)) {
      if (deadline(session) <= Date.now()) return { status: 'expired' } as const
      return { status: 'ready', session, rider: rider as Rider } as const
    }
  } catch { /* Invalid storage or browser privacy restrictions. */ }
  return { status: 'invalid' } as const
}

export function persist(session?: DemoSession, rider?: Rider) {
  try {
    if (session) sessionStorage.setItem(key, JSON.stringify({ session, rider }))
    else sessionStorage.removeItem(key)
    return true
  } catch { return false }
}
