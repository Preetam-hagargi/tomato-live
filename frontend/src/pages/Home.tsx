import { Database, Layers, Zap, Radio, KeyRound, Server, FlaskConical } from 'lucide-react'
import { roles } from '../utils/roles'
import { RoleCard } from '../components/RoleCard'
import { usePageTitle } from '../hooks/usePageTitle'

const stack = [
  ['Fastify', Zap], ['PostgreSQL', Database], ['Redis', Layers],
  ['BullMQ', Server], ['JWT', KeyRound], ['SSE', Radio],
] as const
const results = [
  ['200/200', 'Simulated deliveries'], ['0', 'Reported double assignments'],
  ['12/12', 'Automated tests passed'], ['93s', 'Simulation runtime'],
]

export function Home() {
  usePageTitle('Overview')
  return <>
    <section className="hero">
      <div>
        <div className="label"><span /> Real-time food delivery</div>
        <h1>From Kitchen to<br />Doorstep,<br /> <em>in Real Time.</em></h1>
        <p>Explore how intelligent dispatch and live tracking connect restaurants, riders and customers from order to delivery.</p>
      </div>
      <img src="/delivery.svg" width="550" height="350" alt="" />
    </section>
    <section id="roles">
      <div className="flex items-baseline flex-wrap justify-between gap-1 mb-5">
        <h2>Choose your role</h2>
        <p className="text-sm">Your own demo session · No sign-in required</p>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {roles.map(role => <RoleCard key={role.path} role={role} />)}
      </div>
    </section>
    <section id="stack" className="flex flex-wrap items-center justify-between gap-5">
      <h2>Tech stack</h2>
      <ul className="flex flex-wrap gap-x-7 gap-y-4">
        {stack.map(([name, Icon]) => <li key={name} className="flex items-center gap-2">
          <Icon size={18} />{name}
        </li>)}
      </ul>
    </section>
    <section id="results">
      <h2 className="flex gap-3 items-center"><FlaskConical size={22} />Historical local test results</h2>
      <dl className="grid grid-cols-2 md:grid-cols-4 gap-6">
        {results.map(([value, label]) => <div key={label} className="flex flex-col-reverse">
          <dt>{label}</dt><dd>{value}</dd>
        </div>)}
      </dl>
    </section>
  </>
}
