import { useQuery } from '@tanstack/react-query'
import { Activity, Radio, Server } from 'lucide-react'
import { label, stages, type Client, type Restaurant } from '../customer/model'
import type { Profile } from '../rider/data'
import { Explorer, Feed, type RecordedEvent } from './Explorer'
import { Engineering } from './Engineering'
import './admin.css'

type Counts = Record<string, number>
import { Lab } from './Lab'

export type Overview = {
  scope: 'demo_session'
  session_id: string
  orders: { total: number; delivered: number; assigned: number; by_status: Counts; by_payment_status: Counts }
  riders: Profile[]
  offers: Counts
  recent_events: RecordedEvent[]
}

function Breakdown({ title, counts }: { title: string; counts: Counts }) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  return <section><h2>{title}</h2>
    {Object.entries(counts).map(([key, n]) => <div className="op-bar" key={key}>
      {label(key)}<progress value={n} max={total || 1} /><b>{n}</b>
    </div>)}
  </section>
}

function Health({ client }: { client: Client }) {
  const health = useQuery({
    queryKey: ['admin', 'health'], refetchInterval: 10000, retry: false,
    queryFn: async ({ signal }) => {
      const result = await client.request<{ ok: boolean }>('/health', { signal })
      if (!result.ok) throw Error('Health check failed')
      return true
    },
  })
  return <div className="op-health">
    <Server size={18} />
    <div><b className={health.isError ? 'op-error' : health.data ? 'op-ok' : ''}>
      {health.isError ? 'Check failed · component unknown' : health.data ? 'Combined check passed' : 'Checking services…'}
    </b> · API / PostgreSQL / Redis
    <p>Last success · {health.dataUpdatedAt ? new Date(health.dataUpdatedAt).toLocaleString() : 'None yet'}</p></div>
  </div>
}

export function Admin({ client, sessionId, riderIds }: { client: Client; sessionId: string; riderIds: string[] }) {
  const overview = useQuery({
    queryKey: ['admin', sessionId], refetchInterval: 3000, retry: false,
    queryFn: async ({ signal }) => {
      const data = await client.request<Overview>('/api/demo/admin/overview', { signal })
      if (data.scope !== 'demo_session' || data.session_id !== sessionId) throw Error('Unexpected scope')
      return data
    },
  })
  const restaurant = useQuery({
    queryKey: ['admin', 'pickup', sessionId],
    queryFn: ({ signal }) => client.request<{ restaurants: Restaurant[] }>('/api/restaurants', { signal }),
  })
  const data = overview.data
  const orders = data?.orders
  const riders = [...(data?.riders ?? [])].sort((a,b) => riderIds.indexOf(a.id) - riderIds.indexOf(b.id))
  const events = [...new Map(data?.recent_events.map(e => [e.id, e])).values()]
  return <div className="ops">
    <div className="op-top">
      <div><div className="label">Demo admin · Read only</div><h1>Session operations</h1></div>
      <Health client={client} />
    </div>
    <Lab client={client} riderIds={riderIds} sessionId={sessionId} riders={riders}/>
    {overview.isPending && <p>Loading session…</p>}
    {overview.isError && <strong role="alert">Overview unavailable. Any retained readings may be stale. Retrying…</strong>}
    {data && orders && <>
      <div className="op-line"><Activity size={17}/> Session snapshot · {new Date(overview.dataUpdatedAt).toLocaleTimeString()} · Refreshes every 3s</div>
      <div className="op-stats">
        {[
          ['Total orders', orders.total], ['Active', orders.total - orders.delivered - orders.by_status.CANCELLED],
          ['Delivered', orders.delivered], ['Assigned', orders.assigned],
          ['Paid', orders.by_payment_status.PAID], ['Payment pending', orders.by_payment_status.PENDING],
          ['Pending offers', data.offers.PENDING], ['Online riders', riders.filter(r => r.online).length + '/' + riders.length],
        ].map(([title, value]) => <div key={title}>{title}<strong>{value}</strong></div>)}
      </div>
      <p>Active excludes delivered and cancelled orders. Assigned counts all orders with a rider ID, including completed deliveries.</p>
      <section><h2>Order pipeline</h2>
        <div className="op-pipe">{stages.map(stage => <div key={stage}>{label(stage)}<strong>{orders.by_status[stage]}</strong></div>)}</div>
        <p>Current stage per order · Cancelled separately · <b>{orders.by_status.CANCELLED}</b></p>
      </section>
      <div className="op-grid">
        <Breakdown title="Payment status" counts={orders.by_payment_status}/>
        <Breakdown title="Dispatch offers" counts={data.offers}/>
      </div>
      <div className="op-grid">{riders.map((r,i) => <section key={r.id}>
        <h2><Radio size={18}/> Rider {i+1} <span className={r.online ? 'op-ok' : ''}>{r.online ? 'Online' : 'Offline'}</span></h2>
        <code>{r.id}</code>
        <div className="op-bar">Active orders<progress value={r.active_orders} max={r.capacity}/><b>{r.active_orders}/{r.capacity}</b></div>
        <p>{r.pending_offers} unexpired offers · {r.available_capacity} slots available</p>
        <p>{r.location ? 'Location updated ' + Math.max(0, Math.floor((overview.dataUpdatedAt-r.location.at)/1000)) + 's before snapshot' : 'No fresh location'}</p>
      </section>)}</div>
      <Explorer client={client} events={events} riders={riders} pickup={restaurant.data?.restaurants[0]?.pickup_location}/>
      <section><h2>Recent recorded events</h2>
        <p>Latest 25 session records. Polling can miss events between snapshots. This is a partial feed, separate from server logs.</p>
        <Feed events={events}/>
      </section>
    </>}
    <Engineering/>
  </div>
}
