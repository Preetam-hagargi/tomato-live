import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiError, createClient, createSession } from '../api/client'
import { actorFor, deadline, persist, restore } from '../utils/session'
import type { DemoSession, Identity, Rider } from '../types/session'
import { roles } from '../utils/roles'

type State =
  | { status: 'idle' | 'invalid' | 'expired' | 'creating' }
  | { status: 'failed', error: ApiError }
  | { status: 'ready', session: DemoSession, rider: Rider }

type Demo = {
  state: State
  identity?: Identity
  actorId?: string
  client?: ReturnType<typeof createClient>
  start: (replace?: boolean) => void
  selectRider: (rider: Rider) => void
  saved: boolean
}

const Context = createContext<Demo | null>(null)

export function useDemo() {
  const demo = useContext(Context)
  if (!demo) throw new Error('Missing demo provider')
  return demo
}

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(restore)
  const [saved, setSaved] = useState(true)
  const busy = useRef(false)
  const { pathname } = useLocation()
  const role = roles.find(r => r.path === pathname.replace(/\/$/, '').toLowerCase())
  const session = state.status === 'ready' ? state.session : undefined
  const rider = state.status === 'ready' ? state.rider : 0
  const identity = session && role
    ? role.identity === 'rider' ? (rider === 0 ? 'rider1' : 'rider2') : role.identity
    : undefined

  const expire = useCallback(() => {
    setState(current => current.status === 'ready' && current.session === session
      ? { status: 'expired' } : current)
  }, [session])

  useEffect(() => {
    if (!session) {
      persist()
      return
    }
    const check = () => { if (deadline(session) <= Date.now()) expire() }
    const timer = window.setTimeout(expire, Math.max(0, deadline(session) - Date.now()))
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [session, expire])

  async function start(replace = false) {
    if (busy.current || (!replace && session && deadline(session) > Date.now())) return
    busy.current = true
    persist()
    setState({ status: 'creating' })
    try {
      const fresh = await createSession()
      setSaved(persist(fresh, 0))
      setState({ status: 'ready', session: fresh, rider: 0 })
    } catch (error) {
      setState({ status: 'failed', error: error instanceof ApiError ? error : new ApiError(0, 'NETWORK_ERROR') })
    } finally {
      busy.current = false
    }
  }

  function selectRider(next: Rider) {
    if (!session) return
    setSaved(persist(session, next))
    setState({ status: 'ready', session, rider: next })
  }

  // Each identity owns its query cache and in-flight authenticated requests.
  const scope = useMemo(() => ({
    queries: new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
    client: session && identity ? createClient(session, identity, expire) : undefined,
    actorId: session && identity ? actorFor(session, identity).id : undefined,
  }), [session, identity, expire])

  useEffect(() => () => {
    scope.client?.cancel()
    scope.queries.clear()
  }, [scope])

  return <Context.Provider value={{ state, identity, start, selectRider, saved,
    client: scope.client, actorId: scope.actorId }}>
    <QueryClientProvider client={scope.queries}>{children}</QueryClientProvider>
  </Context.Provider>
}
