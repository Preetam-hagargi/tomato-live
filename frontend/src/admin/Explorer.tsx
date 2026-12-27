import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { coords, label, money, stages, summary, type Client, type Order, type Point } from '../customer/model'
import type { Profile } from '../rider/data'

type Row = Order & { customer_id: string; restaurant_id: string }
export type RecordedEvent = { id: string; order_id: string; type: string; created_at: string }
const stamp = (s: string) => new Date(s).toLocaleString()
const descriptions: Record<string,string> = {
  PLACED: 'Customer placed an order', ACCEPTED: 'Kitchen accepted the order', READY: 'Ready for pickup',
  PAYMENT_RECEIVED: 'Payment recorded', RIDER_ASSIGNED: 'Rider assigned', OFFER_EXPIRED: 'Offer window closed',
  PICKED_UP: 'Rider collected the order', DELIVERED: 'Delivery completed', CANCELLED: 'Order cancelled',
}

export function Feed({ events }: { events: RecordedEvent[] }) {
  return <ol className="op-feed">
    {!events.length && <li>No events in this window.</li>}
    {events.map(e => <li key={e.id}><b>{e.type}</b> · {stamp(e.created_at)}
      <p>{descriptions[e.type]}</p><code>{e.order_id}</code></li>)}
  </ol>
}

function Times({ order }: { order: Row }) {
  return <div>{(['created_at','accepted_at','ready_at','picked_up_at','delivered_at'] as const).map(key =>
    order[key] && <p key={key}>{label(key)} · {stamp(order[key])}</p>)}</div>
}

function Locations({ riders, pickup, order }: { riders: Profile[]; pickup?: Point; order?: Row }) {
  const points = [
    { name: 'Restaurant', point: pickup ?? order?.pickup_location, color: '#db3024' },
    ...riders.map((r,i) => ({ name: 'Rider '+(i+1), point: r.location, color: i ? '#684bc2' : '#087968' })),
    { name: 'Selected drop', point: order?.delivery_location, color: '#234689' },
  ].flatMap(({ name, point, color }) => point ? [{ name, color, ...point }] : [])
  const xs = points.map(p => p.lng)
  const ys = points.map(p => p.lat)
  const center = (values: number[]) => (Math.min(...values)+Math.max(...values))/2
  const span = (values: number[]) => Math.max(...values)-Math.min(...values)
  const scale = Math.max(span(xs)/90, span(ys)/80, 0.000001)
  return <section><h2>Location plot</h2>
    <p>North up · Relative coordinates · Overlapping markers may coincide.</p>
    {points.length > 0 && <div className="op-map" aria-hidden>
      {points.map((p,i) => <span key={p.name} style={{ background: p.color,
        left: 50+(p.lng-center(xs))/scale+'%', top: 50-(p.lat-center(ys))/scale+'%' }}>{i+1}</span>)}
    </div>}
    {points.map((p,i) => <div key={p.name}><b style={{ color:p.color }}>{i+1} · {p.name}</b> {coords(p)}</div>)}
    {!pickup && !order?.pickup_location && <p>Pickup unavailable</p>}
    {!order && <p>Select an order to plot its delivery location.</p>}
  </section>
}

type Props = { client: Client; events: RecordedEvent[]; riders: Profile[]; pickup?: Point }

export function Explorer({ client, events, riders, pickup }: Props) {
  const [offset, page] = useState(0)
  const [status, filter] = useState('')
  const [search, find] = useState('')
  const [id, select] = useState('')
  const list = useQuery({
    queryKey: ['admin','orders',offset,status], refetchInterval: 6000,
    queryFn: ({ signal }) => client.request<{ orders: Row[]; has_more: boolean }>(
      `/api/orders?limit=20&offset=${offset}${status ? '&status='+status : ''}`, { signal }),
  })
  const detail = useQuery({
    queryKey: ['admin','detail',id], enabled: !!id, refetchInterval: 3000,
    queryFn: ({ signal }) => client.request<Row>(`/api/orders/${id}`, { signal }),
  })
  const order = detail.data
  const rows = list.data?.orders.filter(o => [o.id,o.customer_id,o.restaurant_id,o.rider_id,summary(o),o.payment_status]
    .join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  return <>
    <section><h2>Order explorer</h2>
      <div className="op-line">
        <input type="search" aria-label="Search this page" placeholder="Search this page · ID, item, payment" value={search} onChange={e=>find(e.target.value)}/>
        <select aria-label="Filter order status" value={status} onChange={e=>{filter(e.target.value);page(0)}}>
          <option value="">All statuses</option>
          {[...stages,'CANCELLED'].map(s=><option key={s} value={s}>{label(s)}</option>)}
        </select>
      </div>
      {list.isError && <p role="alert">Order list update failed.</p>}
      {list.isPending && <p>Loading orders…</p>}
      {rows?.length === 0 && <p>{search || status || offset ? 'No matches on this page.' : 'No orders yet.'}</p>}
      {!!rows?.length && <div className="op-table"><table>
        <thead><tr><th>Order / Customer / Restaurant</th><th>Items / Total</th><th>Status / Payment</th><th>Rider</th><th>Lifecycle · local time</th></tr></thead>
        <tbody>{rows.map(o=><tr key={o.id}>
          <td><button aria-pressed={id===o.id} onClick={()=>select(id===o.id?'':o.id)}>{o.id}</button>
            <p>Customer · {o.customer_id}</p><p>Restaurant · {o.restaurant_id}</p></td>
          <td>{summary(o)}<p>{money(o.total)}</p></td>
          <td><b>{label(o.status)}</b><p>{label(o.payment_status)}</p></td>
          <td>{o.rider_id ?? 'Unassigned'}</td><td><Times order={o}/></td>
        </tr>)}</tbody>
      </table></div>}
      <div className="op-line"><button disabled={!offset} onClick={()=>page(offset-20)}>Previous</button>
        Page {offset/20+1}<button disabled={!list.data?.has_more} onClick={()=>page(offset+20)}>Next</button></div>
    </section>
    <div className="op-grid">
      <section><h2>Order inspector</h2>
        {!id ? <p>Select an order ID above to inspect its current state and recorded events.</p> :
          <><code>{id}</code> <button onClick={()=>select('')}>Close</button></>}
        {id && detail.isPending && <p>Loading details…</p>}
        {detail.isError && <p role="alert">Order update failed.</p>}
        {order && <>
          <h3>{label(order.status)} · {label(order.payment_status)} · {money(order.total)}</h3>
          {summary(order)}<p>Rider · {order.rider_id ?? 'Unassigned'}</p>
          <Times order={order}/>
          <h3>From the latest 25 session events · partial history</h3>
          <Feed events={events.filter(e=>e.order_id===id)}/>
        </>}
      </section>
      <Locations riders={riders} pickup={pickup} order={order}/>
    </div>
  </>
}
