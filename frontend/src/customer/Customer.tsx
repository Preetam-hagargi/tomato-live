import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ReceiptText, ShoppingBag, Store } from 'lucide-react'
import { useDemo } from '../hooks/useDemo'
import { Menu } from './Menu'
import { Details } from './Details'
import { label, money, summary, time } from './model'
import type { HistoryPage, Order, Restaurant } from './model'
import './customer.css'

export function Customer({ scope }: { scope: string }) {
  const { client, saved } = useDemo()
  const cache = useQueryClient()
  const key = 'tomato.orders.' + scope
  const [selected, setSelected] = useState(() => {
    try {
      const id = sessionStorage.getItem(key)
      return id && /^[a-f0-9-]{36}$/.test(id) ? id : ''
    } catch { return '' }
  })
  const [offset, setOffset] = useState(0)
  const [orders, setOrders] = useState(Boolean(selected))
  const [notice, setNotice] = useState('')
  const restaurant = useQuery({
    queryKey: ['restaurants'], enabled: !!client,
    queryFn: async ({ signal }) => (await client!.request<{ restaurants: Restaurant[] }>(
      '/api/restaurants', { signal })).restaurants[0] ?? null,
  })
  const history = useQuery({
    queryKey: ['history', offset], enabled: !!client,
    queryFn: ({ signal }) => client!.request<HistoryPage>(`/api/orders?limit=20&offset=${offset}`, { signal }),
    refetchInterval: orders ? 20000 : 30000,
  })
  if (!client) return null
  const active = selected || history.data?.orders[0]?.id
  function select(id: string, placed = false) {
    setNotice(placed ? 'Order placed. Confirm simulated payment to continue.' : '')
    setSelected(id)
    try { sessionStorage.setItem(key, id) } catch { /* In-memory selection still works. */ }
    setOrders(true)
    window.scrollTo(0, 0)
  }
  function placed(order: Order) {
    setOffset(0)
    cache.setQueryData(['order', order.id], order)
    void cache.invalidateQueries({ queryKey: ['history'] })
    select(order.id, true)
  }

  return <div className="customer">
    <div className="customer-head">
      <div>
        <div className="label"><Store size={17} />{restaurant.data?.name ?? 'Customer demo'}</div>
        <h1>{orders ? 'Your orders' : 'Welcome! What’s cooking?'}</h1>
      </div>
      <div className="tabs" role="group" aria-label="Customer views">
        <button aria-pressed={!orders} onClick={() => setOrders(false)}><ShoppingBag size={17}/>Menu</button>
        <button aria-pressed={orders} onClick={() => {
          setOrders(true)
          void history.refetch()
        }}><ReceiptText size={17}/>My orders</button>
      </div>
    </div>
    {!saved && <p role="alert">Tab storage unavailable. Refreshing may lose this demo.</p>}
    {!orders ? <>
      {restaurant.isPending ? <p role="status">Finding your restaurant…</p> :
        restaurant.error || !restaurant.data ? <p role="alert">Restaurant unavailable. <button onClick={() => restaurant.refetch()}>Retry</button></p> :
          <Menu client={client} restaurant={restaurant.data} scope={scope} placed={placed}/>}
    </> : <div className="shop-grid">
      <div>
        {active ? <Details key={active} id={active} client={client} notice={notice} /> :
          <section className="panel"><h2>{history.isPending ? 'Loading orders…' : history.error ? 'Orders unavailable' : 'No orders yet'}</h2>
            <button className="action" onClick={() => setOrders(false)}>Browse menu</button></section>}
      </div>
      <aside className="panel history">
        <h2>Order history</h2>
        {history.isPending && <p>Loading history…</p>}
        {history.error && <p role="alert">{history.error.message} <button onClick={() => history.refetch()}>Retry</button></p>}
        {history.data?.orders.length === 0 && <p>Your orders will appear here.</p>}
        {history.data?.orders.map(o => <button className="past" key={o.id} aria-pressed={active === o.id}
          onClick={() => select(o.id)}>
          <span className="row"><strong>{label(o.status)}</strong><strong>{money(o.total)}</strong></span>
          <span>{summary(o)}</span>
          <small>{time(o.created_at)} · {label(o.payment_status)}</small>
        </button>)}
        {(offset > 0 || history.data?.has_more) && <div className="row">
          <button disabled={!offset || history.isFetching} onClick={() => setOffset(offset - 20)}>Previous</button>
          <span>Page {offset / 20 + 1}</span>
          <button disabled={!history.data?.has_more || history.isFetching} onClick={() => setOffset(offset + 20)}>Next</button>
        </div>}
      </aside>
    </div>}
  </div>
}
