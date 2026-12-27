import { Clock3, LoaderCircle, Play, WifiOff } from 'lucide-react'
import { useDemo } from '../hooks/useDemo'

export function SessionGate({ name }: { name: string }) {
  const { state, start } = useDemo()
  const loading = state.status === 'creating'
  const failed = state.status === 'failed'
  const [heading, message] = (() => {
    if (loading) return ['Creating your demo…', 'Setting up your restaurant, customer and two riders.']
    if (state.status === 'expired') return ['Session expired', 'Start a fresh demo to continue with new demo accounts.']
    if (state.status === 'invalid') return ['Unable to restore this demo', 'The saved session is missing or invalid. Start a fresh demo to continue.']
    if (failed) {
      const { status, message } = state.error
      if (status === 404) return ['Demo mode unavailable', 'The demo endpoint is missing. Check that demo mode is enabled and restart the backend.']
      if (status === 429) return ['Demo limit reached', message]
      if (status === 0 || status >= 500) return ['Backend unavailable', message]
      return ['Unable to start the demo', message]
    }
    return ['Start your demo', 'Explore all four roles in one private, hour-long demo session.']
  })()
  const Icon = loading ? LoaderCircle : failed ? WifiOff : state.status === 'expired' ? Clock3 : Play
  return <section className="preview flex flex-col items-center text-center" aria-live="polite">
    <span className="tile"><Icon size={32} className={loading ? 'motion-safe:animate-spin' : ''} /></span>
    <div className="label">{name} demo</div>
    <h1>{heading}</h1>
    <p>{message}</p>
    {!loading && <button className="action" onClick={() => start()}>{failed ? 'Try again' : 'Start demo'}</button>}
  </section>
}
