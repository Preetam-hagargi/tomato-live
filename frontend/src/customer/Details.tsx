import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Radio, ShieldCheck } from 'lucide-react'
import { coords, done, label, money, post, stages, summary, time } from './model'
import type { Client, Order, Point } from './model'
import { useTracking } from './useTracking'
import { Support } from './Support'

function Plot({ order, location }: { order: Order; location: Point | null }) {
  const points = [
    { name: 'Pickup', point: order.pickup_location },
    { name: 'Demo drop-off', point: order.delivery_location },
    ...(location ? [{ name: 'Rider', point: location }] : []),
  ]
  const x = points.map(p => p.point.lng * Math.cos(order.pickup_location.lat * Math.PI / 180))
  const y = points.map(p => p.point.lat)
  const mid = (values: number[]) => (Math.max(...values) + Math.min(...values)) / 2
  const scale = Math.max((Math.max(...x) - Math.min(...x)) / 260, (Math.max(...y) - Math.min(...y)) / 112, 0.000001)
  return <div className="plot">
    <svg viewBox="0 0 320 164" role="img" aria-label="Relative positions, north up">
      {points.map(({ name }, i) => <g key={name} transform={`translate(${160 + (x[i] - mid(x)) / scale} ${82 - (y[i] - mid(y)) / scale})`}>
        <circle r={i === 2 ? 10 : 15} fill={['#17694d', '#dc3024', '#443897'][i]} stroke="white" strokeWidth="2"/>
        <text y="4" textAnchor="middle" fill="white" fontSize="11" fontWeight="bold">{name[0]}</text>
      </g>)}
    </svg>
    <div><b>Relative locations</b>
      {points.map(({ name, point }) => <p key={name}>{name}<br/><strong>{coords(point)}</strong></p>)}
    </div>
  </div>
}

type Payment = { simulated: boolean; order_id: string; payment_status: string; amount: number; duplicate: boolean }

export function Details({ client, id, notice }: { client: Client; id: string; notice: string }) {
  const cache = useQueryClient()
  const dialog = useRef<HTMLDialogElement>(null)
  const [action, setAction] = useState<'pay' | 'cancel'>('pay')
  const [message, setMessage] = useState('')
  const detail = useQuery({
    queryKey: ['order', id],
    queryFn: ({ signal }) => client.request<Order>(`/api/orders/${id}`, { signal }),
    refetchOnWindowFocus: false,
  })
  const o = detail.data
  const active = !!o && !done(o)
  const live = useTracking(client, id, active)
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (action === 'pay') {
        const payment = await client.request<Payment>(`/api/demo/orders/${id}/pay`, post({}))
        if (!payment.simulated || payment.order_id !== id || payment.payment_status !== 'PAID') {
          throw new Error('Payment could not be confirmed. Check the order before retrying.')
        }
        return payment.duplicate ? 'Simulated payment already confirmed.' : 'Simulated payment confirmed · ' + money(payment.amount)
      }
      const cancelled = await client.request<Order>(`/api/orders/${id}/status`, post({ status: 'CANCELLED' }))
      cache.setQueryData(['order', id], cancelled)
      return 'Order cancelled.'
    },
    onSuccess: result => {
      setMessage(result)
      dialog.current?.close()
    },
    onSettled: async () => {
      await Promise.all([cache.invalidateQueries({ queryKey: ['order', id] }),
        cache.invalidateQueries({ queryKey: ['history'] })])
    },
  })
  function confirm(next: typeof action) {
    setAction(next)
    mutation.reset()
    dialog.current?.showModal()
  }
  if (!o) return <section className="panel">{detail.error
    ? <p role="alert">{detail.error.message} <button onClick={() => detail.refetch()}>Retry</button></p>
    : <p>Loading order…</p>}</section>
  const pending = o.status === 'PLACED' && o.payment_status === 'PENDING'
  const cancel = o.status === 'PLACED' || o.status === 'ACCEPTED'
  const dates = [o.created_at, o.accepted_at, o.ready_at, o.picked_up_at, o.delivered_at]
  const progress = stages.findIndex(s => s === o.status)
  const connected = live.connection === 'Live'
  return <>
    <section className="panel details">
      <div className="row"><h2>{label(o.status)}</h2>
        {active && <span className={'pill ' + (connected ? 'connected' : '')}><Radio size={15}/> {live.connection}</span>}
      </div>
      <small className="order-id">Order {id}</small>
      {detail.error && <p role="alert">Could not refresh. <button onClick={() => detail.refetch()}>Retry</button></p>}
      {active && live.connection === 'Paused' && <button onClick={live.resume}>Retry tracking</button>}
      <div className="row"><span>{summary(o)}</span><strong>{money(o.total)}</strong></div>
      <div className="row"><b>Payment</b><span className="pill">{label(o.payment_status)}</span></div>
      <p role="status">{o.status === 'CANCELLED' ? 'Order cancelled.' : message || (pending && notice)}</p>
      {cancel && <div className="flex flex-wrap gap-5">
        {pending && <button className="action pay" disabled={mutation.isPending} onClick={() => confirm('pay')}>Simulate payment</button>}
        <button className="cancel" disabled={mutation.isPending} onClick={() => confirm('cancel')}>Cancel order</button>
      </div>}
      <ol className="timeline">
        {stages.map((s,i) => {
          const reached = progress >= i || !!dates[i]
          if (o.status === 'CANCELLED' && !reached) return null
          return <li key={s} className={reached ? 'reached' : ''} aria-current={s === o.status ? 'step' : undefined}>
            <span>{reached && <Check size={15}/>}</span><b>{label(s)}</b>
            {dates[i] && <small>{time(dates[i])}</small>}
          </li>
        })}
        {o.status === 'CANCELLED' && <li className="reached"><span>×</span><b>Cancelled</b></li>}
      </ol>
      {active && <>
        <div className="row"><b>Delivery ETA</b><strong>{connected && live.eta !== null
          ? Math.ceil(live.eta / 60) + ' min' : 'Waiting for estimate'}</strong></div>
        <p>{o.rider_id ? 'Assigned rider · ' + o.rider_id : 'Waiting for rider assignment'}</p>
        <Plot order={o} location={connected ? live.location : null}/>
        {o.rider_id && <small>{connected && live.location
          ? 'Last rider ping · ' + new Date(live.location.at).toLocaleTimeString() : 'Waiting for a fresh rider location'}</small>}
      </>}
      <dialog ref={dialog} aria-labelledby="decision" onCancel={e => { if (mutation.isPending) e.preventDefault() }}>
        <ShieldCheck size={34} color="var(--red)"/>
        <h2 id="decision">{action === 'pay' ? 'Simulate payment?' : 'Cancel this order?'}</h2>
        <p>{action === 'pay' ? 'Confirm a demo payment of ' + money(o.total) + '. No real money will be charged.'
          : 'This action cannot be undone. Paid demo orders will be marked for a refund.'}</p>
        {mutation.error && <p role="alert">{mutation.error.message}</p>}
        <div className="row">
          <button disabled={mutation.isPending} onClick={() => dialog.current?.close()}>Back</button>
          <button className="action" disabled={mutation.isPending || (action === 'pay' ? !pending : !cancel)}
            onClick={() => mutation.mutate()}>{mutation.isPending ? 'Confirming…' : mutation.error ? 'Retry' :
              action === 'pay' ? 'Confirm payment' : 'Confirm cancellation'}</button>
        </div>
      </dialog>
    </section>
    <Support client={client} id={id} />
  </>
}
