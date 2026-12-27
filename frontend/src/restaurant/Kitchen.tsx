import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BellRing, ChefHat, CircleCheck, CookingPot, PackageCheck, RefreshCw, Store, Timer, Utensils } from 'lucide-react'
import { money } from '../customer/model'
import type { Client, Food, Restaurant } from '../customer/model'
import { AutoStep, nextStep, useKitchen } from './useKitchen'
import type { Ticket } from './useKitchen'
import { TicketCard } from './TicketCard'
import './kitchen.css'

const lanes = [
  { title: 'Incoming', statuses: ['PLACED'], icon: BellRing, empty: 'No incoming orders' },
  { title: 'Preparing', statuses: ['ACCEPTED'], icon: CookingPot, empty: 'Nothing cooking yet' },
  { title: 'Ready for pickup', statuses: ['READY'], icon: PackageCheck, empty: 'No meals awaiting pickup' },
  { title: 'Completed', statuses: ['PICKED_UP', 'DELIVERED'], icon: CircleCheck, empty: 'No pickups yet' },
]

function Arrivals({ orders }: { orders: Ticket[] }) {
  const known = useRef<Set<string> | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const seen = known.current
    const count = seen ? orders.filter(o => o.status === 'PLACED' && !seen.has(o.id)).length : 0
    known.current = new Set(orders.map(o => o.id))
    if (count) {
      const timer = window.setTimeout(() => setNotice(count === 1 ? 'New order received' : count + ' new orders received'), 0)
      return () => clearTimeout(timer)
    }
  }, [orders])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 6500)
    return () => clearTimeout(timer)
  }, [notice])
  return <div role="status">{notice && <div className="arrival"><BellRing size={18}/>{notice}</div>}</div>
}

export function Kitchen({ client, restaurantId }: { client: Client; restaurantId: string }) {
  const { board, auto, visible, actions, advance, toggle } = useKitchen(client, restaurantId)
  const restaurant = useQuery({
    queryKey: ['kitchen-name', restaurantId],
    queryFn: async ({ signal }) => {
      const result = await client.request<{ restaurants: Restaurant[] }>('/api/restaurants', { signal })
      const own = result.restaurants.find(r => r.id === restaurantId)
      if (!own) throw new Error('Restaurant unavailable.')
      return own
    },
  })
  const menu = useQuery({
    queryKey: ['kitchen-menu', restaurantId],
    queryFn: ({ signal }) => client.request<{ items: Food[] }>(`/api/restaurants/${restaurantId}/menu`, { signal }),
  })
  const orders = board.data ?? []
  const columns = lanes.map(lane => ({ ...lane, orders: orders.filter(o => lane.statuses.includes(o.status)) }))
  const cancelled = orders.filter(o => o.status === 'CANCELLED')
  const running = auto && visible && !board.error
  function card(order: Ticket) {
    const action = actions[order.id]
    return <TicketCard key={order.id} client={client} advance={advance} order={order}
      automatic={auto && !action?.error} {...action}/>
  }
  return <div className="kitchen">
    <div className="k-row kitchen-head">
      <div>
        <div className="label"><Store size={16}/>Restaurant</div>
        <h1>{restaurant.data?.name ?? 'Kitchen overview'}</h1>
        {restaurant.error && <p role="alert">{restaurant.error.message} <button onClick={() => restaurant.refetch()}>Retry</button></p>}
      </div>
      <div className="k-row sync">
        <small>{board.dataUpdatedAt ? 'Last updated ' + new Date(board.dataUpdatedAt).toLocaleTimeString() : 'Waiting for orders'}</small>
        <button className="refresh" disabled={board.isFetching} onClick={() => board.refetch()}>
          <RefreshCw className={board.isFetching ? 'motion-safe:animate-spin' : ''} size={16}/>Refresh
        </button>
      </div>
    </div>
    <section aria-label="Kitchen overview" className="k-grid overview">
      {columns.map(({ title, icon: Icon, orders }) => <div key={title} className="metric">
        <span className="k-icon"><Icon size={21}/></span>
        <div><span>{title}</span><strong>{board.data ? orders.length : '—'}</strong></div>
      </div>)}
    </section>
    <section className="auto-bar">
      <ChefHat size={25}/>
      <div><b>Auto Kitchen</b>
        <p>Accept paid orders and simulate 5 seconds of prep before marking them ready. Runs only while this dashboard is active.</p>
      </div>
      <button role="switch" aria-checked={auto} aria-label="Auto Kitchen" onClick={toggle}>
        {auto ? 'On' : 'Off'}<span/>
      </button>
    </section>
    <div className="k-row board-head">
      <h2>Order board</h2>
      <small><Timer size={16}/> {board.error ? 'Updates interrupted' : visible ? 'Refreshes every 4s' : 'Updates paused'}</small>
    </div>
    {board.isPending && <p role="status">Loading all orders…</p>}
    {board.error && <p role="alert">Could not refresh orders. {board.data && 'Showing the last successful update.'} Auto Kitchen paused. <button onClick={() => board.refetch()}>Retry</button></p>}
    {board.data && <>
      <Arrivals orders={board.data}/>
      {running && orders.map(order => nextStep(order) && !actions[order.id]?.error && !actions[order.id]?.busy
        ? <AutoStep key={order.id + order.status} ticket={order} advance={advance}/> : null)}
      <div className="k-grid board">
        {columns.map(lane => <section className="lane" key={lane.title}>
          <h3>{lane.title}<span>{lane.orders.length}</span></h3>
          {lane.orders.length ? lane.orders.map(card) : <p className="empty-lane">{lane.empty}</p>}
        </section>)}
      </div>
      <details className="cancelled">
        <summary>Cancelled orders ({cancelled.length})</summary>
        {cancelled.length ? <div className="k-grid">{cancelled.map(card)}</div> : <p>No cancelled orders.</p>}
      </details>
    </>}
    <section className="k-menu">
      <h2><Utensils size={20}/>Restaurant menu</h2>
      {menu.isPending && <p>Loading menu…</p>}
      {menu.error && <p role="alert">{menu.error.message} <button onClick={() => menu.refetch()}>Retry</button></p>}
      {menu.data?.items.length === 0 && <p>No menu items available.</p>}
      <div className="k-grid">
        {menu.data?.items.map(food => <div key={food.id}>
          <img src={'/' + food.id + '.svg'} width="78" alt=""/>
          <div><b>{food.name}</b><p>{money(food.price)}</p></div>
        </div>)}
      </div>
    </section>
  </div>
}
