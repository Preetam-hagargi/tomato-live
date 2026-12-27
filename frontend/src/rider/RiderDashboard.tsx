import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bike, CheckCheck, Clock3, MapPin, Navigation, PackageOpen, Radio, RefreshCw, Timer, Zap } from 'lucide-react'
import type { Client, Order, Point } from '../customer/model'
import { coords, label, money, summary, time } from '../customer/model'
import type { Rider } from '../types/session'
import { isActive } from './data'
import type { TimedOffer } from './data'
import { drop, pickup, useRider } from './useRider'
import './rider.css'

type Controls = ReturnType<typeof useRider>
type Props = { client: Client; id: string; index: Rider; restaurantId: string; selectRider: (rider: Rider) => void }

function Stops({ order }: { order: Pick<Order, 'pickup_location' | 'delivery_location'> }) {
  return <div className="stops">
    <span><MapPin size={16}/>Pickup <b>{coords(order.pickup_location)}</b></span>
    <span><Navigation size={16}/>Drop-off <b>{coords(order.delivery_location)}</b></span>
  </div>
}

function Incoming({ offer, controls }: { offer: TimedOffer; controls: Controls }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((offer.deadline - now) / 1000))
  const disabled = !seconds || controls.busy || controls.auto || !controls.sharing
  return <article className="offer">
    <div className="r-row"><b>Delivery offer</b><span className="badge" role="timer">
      <Timer size={15}/>{seconds ? seconds + 's left' : 'Expired'}</span></div>
    <small>Offer {offer.offer_id}</small>
    <small>Order {offer.order_id}</small>
    <small>Created {new Date(offer.created_at).toLocaleTimeString()}</small>
    <Stops order={offer}/>
    <div className="r-row">
      <button className="secondary" disabled={disabled} onClick={() => controls.manual({ type: 'reject', offer })}>Reject</button>
      <button className="action accept" disabled={disabled} onClick={() => controls.manual({ type: 'accept', offer })}>Accept</button>
    </div>
    {!controls.sharing && <p>Go online to respond to this offer.</p>}
  </article>
}

function OrderInfo({ order, client }: { order: Order; client: Client }) {
  const detail = useQuery({
    queryKey: ['delivery', order.id, order.status],
    queryFn: async ({ signal }) => {
      const data = await client.request<Order>(`/api/orders/${order.id}`, { signal })
      if (data.rider_id !== order.rider_id || data.id !== order.id) throw new Error('Delivery unavailable')
      return data
    },
  })
  if (detail.error) return <button onClick={() => detail.refetch()}>Retry order details</button>
  if (!detail.data) return <p>Loading details…</p>
  const current = detail.data
  return <div className="r-details">
    <small>Order {current.id}</small>
    <span>Order total {money(current.total)} · {label(current.payment_status)}</span>
    <small>Placed {time(current.created_at)}</small>
    {current.accepted_at && <small>Accepted {time(current.accepted_at)}</small>}
    {current.ready_at && <small>Ready {time(current.ready_at)}</small>}
    {current.picked_up_at && <small>Picked up {time(current.picked_up_at)}</small>}
    {current.delivered_at && <small>Delivered {time(current.delivered_at)}</small>}
  </div>
}

function Delivery({ order, controls, client }: { order: Order; controls: Controls; client: Client }) {
  const [open, setOpen] = useState(false)
  const collecting = order.status === 'READY'
  const moving = controls.target || !controls.sharing || controls.auto || controls.busy
  return <article className="delivery" data-state={order.status}>
    <div className="r-row">
      <button className="order-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        #{order.id.slice(0,8).toUpperCase()} · {open ? 'Hide details' : 'Details'}
      </button>
      <span className="badge">{label(order.status)}</span>
    </div>
    <b>{summary(order)}</b>
    <small>Placed {time(order.created_at)} · {label(order.payment_status)} · {money(order.total)}</small>
    {open && <OrderInfo client={client} order={order}/>}
    {isActive(order) && <>
      <Stops order={order}/>
      <div className="moves">
        <button disabled={!!moving} onClick={() => controls.setTarget(pickup(order))}>Move toward restaurant</button>
        <button disabled={!!moving} onClick={() => controls.setTarget(drop(order))}>Move toward delivery location</button>
      </div>
      <button className="action transition-order" disabled={controls.auto || controls.busy}
        onClick={() => controls.manual({ type: collecting ? 'pickup' : 'deliver', order })}>
        {collecting ? 'Confirm Pickup' : 'Complete Delivery'}
      </button>
    </>}
  </article>
}

function LocationPanel({ controls, active }: { controls: Controls; active: Order[] }) {
  const here = controls.profile.data?.location
  const restaurant = controls.restaurant.data
  const job = active.find(o => o.id === controls.target?.orderId) ?? active.at(-1)
  const points: [string, Point][] = []
  const kitchen = job?.pickup_location ?? restaurant?.pickup_location
  if (kitchen) points.push(['Restaurant', kitchen])
  if (job) points.push(['Drop-off', job.delivery_location])
  if (here) points.push(['Rider', here])
  const x = points.map(([, p]) => p.lng * Math.cos((kitchen?.lat ?? 0) * Math.PI / 180))
  const y = points.map(([, p]) => p.lat)
  const center = (v: number[]) => (Math.max(...v) + Math.min(...v)) / 2
  const scale = Math.max((Math.max(...x)-Math.min(...x))/285, (Math.max(...y)-Math.min(...y))/130, 0.000001)
  return <section className="r-panel location-panel">
    <h2><MapPin/>Simulated location</h2>
    <p>Relative positions · North up · No GPS or road routing</p>
    <svg viewBox="0 0 340 180" className="position-map" role="img" aria-label="Simulated rider and stop positions">
      {points.map(([name], i) => <g key={name}
        transform={`translate(${170+(x[i]-center(x))/scale},${90-(y[i]-center(y))/scale})`}>
        <circle r={name === 'Rider' ? 11 : 18} stroke="white" strokeWidth="2"
          fill={name === 'Rider' ? '#df3024' : name === 'Drop-off' ? '#6345ad' : '#17694d'}/>
        <text textAnchor="middle" y="4" fill="white" fontWeight="800" fontSize="11">
          {name === 'Restaurant' ? 'K' : name[0]}
        </text>
      </g>)}
    </svg>
    {points.map(([name,p]) => <div key={name} className="r-row">
      <b>{name === 'Restaurant' ? 'Kitchen' : name}</b><span>{coords(p)}</span>
    </div>)}
    <small>{here ? 'Last confirmed ping · ' + new Date(here.at).toLocaleTimeString() : 'No fresh rider location'}</small>
    {controls.target && <div className="r-row"><span>Moving to {controls.target.label.toLowerCase()}</span>
      <button className="secondary" onClick={() => controls.setTarget(null)}>Stop movement</button></div>}
    {controls.auto && job && <p>Auto Rider · Heading to {job.status === 'READY' ? 'pickup' : 'drop-off'}</p>}
  </section>
}

export function RiderDashboard({ client, id, index, restaurantId, selectRider }: Props) {
  const controls = useRider(client,id,restaurantId)
  const { profile, orders, offers, sharing, auto, error, message, restaurant } = controls
  const data = profile.data
  const active = orders.data?.filter(isActive) ?? []
  const history = orders.data?.filter(o => o.status === 'DELIVERED' || o.status === 'CANCELLED') ?? []
  const unavailable = !data || !restaurant.data
  const failure = [profile, orders, offers, restaurant].find(q => q.isError)
  return <div className="partner">
    <div className="r-row partner-heading">
      <div><div className="label"><Bike size={19}/>Delivery partner</div>
        <h1>Rider {index + 1}</h1><small>{id}</small></div>
      <div className="rider-picker" role="group" aria-label="Choose rider">
        {([0,1] as const).map(i => <button key={i} aria-pressed={i === index} onClick={() => selectRider(i)}>Rider {i+1}</button>)}
      </div>
    </div>
    <div className="r-summary">
      <section className="r-panel">
        <div className="r-row"><h2><Radio/>Availability</h2>
          <span className={'badge ' + (data?.online ? 'online' : '')}>{profile.error ? 'Unknown' : data ? data.online ? 'Online' : 'Offline' : 'Checking…'}</span>
        </div>
        <button className={sharing ? 'secondary availability' : 'action availability'} disabled={!sharing && unavailable}
          onClick={() => controls.availability(!sharing)}>{sharing ? 'Go Offline' : 'Go Online'}</button>
        <p>{sharing ? 'Simulated location updates are on while this dashboard is active.' :
          'Updates stopped. Backend availability expires 60 seconds after the last ping.'}</p>
      </section>
      <section className="r-panel workload">
        <h2><PackageOpen/>Workload</h2>
        {data ? <>
          <strong>{data.active_orders}/{data.capacity} active orders</strong>
          <progress max={data.capacity} value={data.active_orders} aria-label="Active orders"/>
          <p>{data.pending_offers} pending offers · {data.available_capacity} available slots</p>
        </> : <p>Waiting for workload data…</p>}
      </section>
      <section className="r-panel">
        <div className="r-row"><h2><Zap/>Auto Rider</h2>
          <button className="r-toggle" role="switch" aria-checked={auto} aria-label="Auto Rider"
            disabled={!auto && (unavailable || controls.busy)} onClick={controls.automate}>{auto ? 'On' : 'Off'}</button>
        </div>
        <p>Stays online, accepts offers and delivers one order at a time. Each simulated leg takes about 5 seconds. Runs only while this dashboard is active.</p>
        {auto && <small>Switching off stops automation and keeps location updates on.</small>}
      </section>
    </div>
    <div role="status">{message && <p className="r-feedback">{message}</p>}</div>
    {(error || failure) && <div role="alert" className="r-row r-error">
      {error || 'Could not refresh rider data. Displayed values may be stale.'}
      <button onClick={() => { void controls.refresh(); void restaurant.refetch() }}>Refresh data</button>
    </div>}
    <div className="r-columns">
      <div>
        <section className="r-panel inbox">
          <div className="r-row"><h2><Clock3/>Incoming offers</h2>
            <button className="reload" aria-label="Refresh rider data" disabled={offers.isFetching} onClick={controls.refresh}><RefreshCw size={17}/></button>
          </div>
          {offers.isPending ? <p>Checking offers…</p> : offers.data?.length === 0 &&
            <p>{sharing ? 'Waiting for nearby delivery offers.' : 'Go online to receive new offers.'}</p>}
          {offers.data?.map(o => <Incoming key={o.offer_id} controls={controls} offer={o}/>)}
        </section>
        <section className="r-panel assignments">
          <h2><Bike/>Active deliveries</h2>
          {orders.isPending ? <p>Loading deliveries…</p> : orders.data && !active.length && <p>No active deliveries.</p>}
          {active.map(o => <Delivery key={o.id} client={client} order={o} controls={controls}/>)}
        </section>
      </div>
      <div>
        <LocationPanel controls={controls} active={active}/>
        <section className="r-panel r-history">
          <h2><CheckCheck/>Delivery history</h2>
          {orders.data && <p>{history.filter(o => o.status === 'DELIVERED').length} delivered · {history.filter(o => o.status === 'CANCELLED').length} cancelled</p>}
          {history.map(o => <Delivery key={o.id} client={client} order={o} controls={controls}/>)}
        </section>
      </div>
    </div>
  </div>
}
