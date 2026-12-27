import type { DemoSession, Identity } from '../types/session'
import { actorFor, deadline, isSession } from '../utils/session'

const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
type Path = `/api/${string}` | '/health'

const messages: Record<number, string> = {
  0: 'Unable to reach the backend. Check the connection and try again.',
  401: 'Your demo session has ended.',
  403: 'This role cannot access that resource.',
  404: 'The requested resource is unavailable.',
  429: 'Too many requests. Wait a minute before trying again.',
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string) {
    super(code === 'ORDER_LIMIT' ? 'Session order limit reached. Start a new demo to place more orders.' :
      messages[status] ?? (status >= 500 ? messages[0] : 'The request could not be completed.'))
    this.status = status
    this.code = code
  }
}

async function send(path: Path, options: RequestInit, streaming = false): Promise<Response> {
  const timeout = AbortSignal.timeout(25000)
  const signal = streaming ? options.signal : options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  try {
    const response = await fetch(base + path, { ...options, signal, redirect: 'error' })
    if (response.ok) return response
    const body = await response.json().catch(() => null)
    throw new ApiError(response.status, body?.error?.code ?? 'HTTP_ERROR')
  } catch (error) {
    if (error instanceof ApiError || options.signal?.aborted) throw error
    throw new ApiError(0, 'NETWORK_ERROR')
  }
}

export async function createSession(): Promise<DemoSession> {
  const response = await send('/api/demo/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  })
  const data: unknown = await response.json().catch(() => null)
  if (!isSession(data) || deadline(data) <= Date.now()) throw new ApiError(502, 'INVALID_SESSION')
  return data
}

export function createClient(session: DemoSession, active: Identity, onUnauthorized: () => void) {
  const pending = new Set<AbortController>()
  return {
    cancel() {
      pending.forEach(controller => controller.abort())
      pending.clear()
    },
    async stream(path: Path, signal: AbortSignal, consume: (body: ReadableStream<Uint8Array>) => Promise<void>) {
      const controller = new AbortController()
      pending.add(controller)
      const combined = AbortSignal.any([controller.signal, signal])
      try {
        if (deadline(session) <= Date.now()) throw new ApiError(401, 'EXPIRED')
        const response = await send(path, {
          signal: combined, cache: 'no-store',
          headers: { Authorization: 'Bearer ' + actorFor(session, active).token, Accept: 'text/event-stream' },
        }, true)
        if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
          throw new ApiError(0, 'INVALID_STREAM')
        }
        await consume(response.body)
      } catch (error) {
        combined.throwIfAborted()
        if (error instanceof ApiError && error.status === 401) onUnauthorized()
        throw error
      } finally {
        controller.abort()
        pending.delete(controller)
      }
    },
    async request<T>(path: Path, options: RequestInit = {}, identity: Identity = active,
      onStatus?: (status: number) => void): Promise<T> {
      const controller = new AbortController()
      pending.add(controller)
      const signal = options.signal
        ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
      try {
        if (deadline(session) <= Date.now()) throw new ApiError(401, 'EXPIRED')
        const headers = new Headers(options.headers)
        headers.set('Authorization', 'Bearer ' + actorFor(session, identity).token)
        const response = await send(path, { ...options, signal, headers })
        onStatus?.(response.status)
        const data = response.status === 204 ? undefined : await response.json()
        signal.throwIfAborted()
        return data as T
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof ApiError && error.status === 401) onUnauthorized()
        throw error
      } finally {
        pending.delete(controller)
      }
    },
  }
}
