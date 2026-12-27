import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bike, ChevronDown, Clock3 } from 'lucide-react'
import { label, money, time } from '../customer/model'
import type { Client } from '../customer/model'
import { nextStep } from './useKitchen'
import type { Advance, Ticket } from './useKitchen'

function Details({ client, order }: { client: Client; order: Ticket }) {
  const detail = useQuery({
    queryKey: ['kitchen-detail', order.id, order.status, order.rider_id, order.payment_status],
    queryFn: async ({ signal }) => {
      const result = await client.request<Ticket>(`/api/orders/${order.id}`, { signal })
      if (result.restaurant_id !== order.restaurant_id || result.id !== order.id) throw new Error('Order unavailable')
      return result
    },
  })
  if (detail.error) return <p role="alert">{detail.error.message} <button onClick={() => detail.refetch()}>Retry</button></p>
  if (!detail.data) return <small>Loading order…</small>
  const data = detail.data
  return <div className="ticket-info">
    <span>Order ID</span><b>{data.id}</b>
    <span>Placed · {time(data.created_at)}</span>
    {data.accepted_at && <span>Accepted · {time(data.accepted_at)}</span>}
    {data.ready_at && <span>Ready · {time(data.ready_at)}</span>}
    {data.picked_up_at && <span>Picked up · {time(data.picked_up_at)}</span>}
    {data.delivered_at && <span>Delivered · {time(data.delivered_at)}</span>}
    {data.rider_id && <span>Rider ID · {data.rider_id}</span>}
  </div>
}

type Props = {
  client: Client
  order: Ticket
  advance: Advance
  busy?: boolean
  error?: string
  automatic: boolean
}

export function TicketCard({ client, order, advance, busy, error, automatic }: Props) {
  const [open, setOpen] = useState(false)
  const next = nextStep(order)
  const waiting = order.status === 'PLACED' && order.payment_status === 'PENDING'
  return <article className="ticket" data-status={order.status}>
    <button className="ticket-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>#{order.id.slice(0,8).toUpperCase()}</strong>
      <ChevronDown size={17}/>
    </button>
    <small><Clock3 size={13}/>{time(order.created_at)}</small>
    <ul>
      {order.items.map((item, i) => <li key={i}><b>{item.quantity}×</b> {item.name}</li>)}
    </ul>
    <div className="k-row">
      <strong>{money(order.total)}</strong>
      <span className={'pay-label ' + order.payment_status}>{waiting ? 'Awaiting payment' : label(order.payment_status)}</span>
    </div>
    <div className="k-row">
      <span className="stage">{label(order.status)}</span>
      {order.rider_id ? <small><Bike size={16}/> Rider assigned</small> :
        order.status === 'READY' && <small>Awaiting rider</small>}
    </div>
    {open && <Details client={client} order={order}/>}
    {error && <p role="alert">{error}</p>}
    {(next || waiting) && <button className="action advance" disabled={!next || busy || automatic}
      onClick={() => advance(order.id, next, false)}>
      {busy ? 'Updating…' : automatic && next ? (next === 'READY' ? 'Auto · Preparing…' : 'Auto · Accepting…') :
        order.status === 'PLACED' ? 'Accept Order' : 'Mark Ready'}
    </button>}
  </article>
}
