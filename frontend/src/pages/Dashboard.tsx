import { Admin } from '../admin/Admin'
import { RiderDashboard } from '../rider/RiderDashboard'
import { Kitchen } from '../restaurant/Kitchen'
import { Customer } from '../customer/Customer'
import { usePageTitle } from '../hooks/usePageTitle'
import { useDemo } from '../hooks/useDemo'
import { SessionGate } from '../components/SessionGate'
import type { Role } from '../types/role'

export function Dashboard({ role }: { role: Role }) {
  usePageTitle(role.name)
  const { state, identity, actorId, selectRider, client } = useDemo()
  const matches = role.identity === 'rider'
    ? identity === 'rider1' || identity === 'rider2'
    : identity === role.identity
  if (state.status !== 'ready' || !matches || !actorId) return <SessionGate name={role.name} />
  if (role.identity === 'rider' && client) {
    return <RiderDashboard key={actorId} client={client} id={actorId} index={state.rider}
      restaurantId={state.session.restaurant.id} selectRider={selectRider} />
  }
  if (role.identity === 'restaurant' && client) {
    return <Kitchen key={actorId} client={client} restaurantId={actorId} />
  }
  if (role.identity === 'customer') {
    const scope = state.session.session_id + '.' + actorId
    return <Customer key={scope} scope={scope} />
  }
  return identity === 'demo_admin' && client
    ? <Admin key={actorId} client={client} sessionId={state.session.session_id}
        riderIds={state.session.riders.map(r => r.id)} />
    : <SessionGate name={role.name} />
}
