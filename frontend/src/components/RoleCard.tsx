import { ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useDemo } from '../hooks/useDemo'
import type { Role } from '../types/role'

export function RoleCard({ role }: { role: Role }) {
  const { start } = useDemo()
  return <Link to={role.path} className="card group" onClick={event => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
      void start()
    }
  }}>
    <div className="flex justify-between items-center">
      <span className="tile"><role.icon size={26} /></span>
      <ArrowUpRight className="arrow" size={21} />
    </div>
    <h3>{role.name}</h3>
    <p>{role.description}</p>
  </Link>
}
