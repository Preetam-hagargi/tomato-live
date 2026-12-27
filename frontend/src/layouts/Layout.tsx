import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowDownRight, Clock3, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { roles } from '../utils/roles'
import { useDemo } from '../hooks/useDemo'
import { deadline } from '../utils/session'

function Countdown({ end }: { end: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((end - now) / 1000))
  const time = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
  return <span className="countdown" role="timer" aria-label="Demo time remaining">
    <Clock3 size={16} /> {time} left
  </span>
}

function SessionControls({ path }: { path: string }) {
  const { state, start } = useDemo()
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  if (state.status !== 'ready') return null
  return <div className="session-controls">
    <select aria-label="Switch role" value={path} onChange={e => navigate(e.target.value)}>
      {roles.map(r => <option key={r.path} value={r.path}>
        {r.identity === 'demo_admin' ? 'Demo Admin' : r.name}
      </option>)}
    </select>
    <Countdown end={deadline(state.session)} />
    <button className="restart" onClick={() => dialog.current?.showModal()}>
      <RotateCcw size={15} /> Start New Demo
    </button>
    <dialog ref={dialog} aria-labelledby="restart-heading">
      <h2 id="restart-heading">Start a new demo?</h2>
      <p>This tab will lose access to your current demo. The previous session will remain on the server until it expires.</p>
      <div className="flex items-center justify-end gap-5">
        <button onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="action" onClick={() => {
          dialog.current?.close()
          start(true)
        }}>Start New Demo</button>
      </div>
    </dialog>
  </div>
}

export function Layout() {
  const { pathname } = useLocation()
  const role = roles.find(r => r.path === pathname.replace(/\/$/, '').toLowerCase())
  return <>
    <header>
      <nav className="wrap flex items-center justify-between gap-4">
        <Link to="/" className="brand flex items-center" aria-label="Tomato Live home">
          <img width="37" height="37" src="/tomato.svg" alt="" />Tomato<span>Live</span>
        </Link>
        {role ? <>
          <SessionControls path={role.path} />
          <Link className="action" to="/"><ArrowLeft size={17} /> Home</Link>
        </> : <div className="flex items-center gap-8">
          <a className="hidden sm:block" href="#stack">Tech stack</a>
          <a className="hidden sm:block" href="#results">Test results</a>
          <a className="action" href="#roles">Explore roles <ArrowDownRight size={17} /></a>
        </div>}
      </nav>
    </header>
    <main className="wrap"><Outlet /></main>
  </>
}
