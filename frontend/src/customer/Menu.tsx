import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRight, MapPin, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react'
import { ApiError } from '../api/client'
import { coords, money } from './model'
import type { Client, Food, Order, Restaurant } from './model'

type Draft = { counts: Record<string, number>; attempt?: { key: string; body: string } }

function restore(key: string): Draft {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (draft?.counts && Object.values(draft.counts).every(n => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100)
      && (!draft.attempt || (typeof draft.attempt.key === 'string' && typeof draft.attempt.body === 'string'))) return draft
  } catch { /* Discard unreadable carts. */ }
  return { counts: {} }
}

export function Menu({ client, restaurant, scope, placed }: {
  client: Client; restaurant: Restaurant; scope: string; placed: (order: Order) => void
}) {
  const storage = 'tomato.cart.' + scope + '.' + restaurant.id
  const [draft, setDraft] = useState(() => restore(storage))
  const [saved, setSaved] = useState(true)
  const busy = useRef(false)
  const menu = useQuery({
    queryKey: ['menu', restaurant.id],
    queryFn: ({ signal }) => client.request<{ items: Food[] }>(`/api/restaurants/${restaurant.id}/menu`, { signal }),
  })
  function save(next: Draft) {
    setDraft(next)
    try {
      sessionStorage.setItem(storage, JSON.stringify(next))
      setSaved(true)
    } catch { setSaved(false) }
  }
  const { lat, lng } = restaurant.pickup_location
  const drop = { lat: lat + 0.01, lng: lng + 0.005 }
  const foods = menu.data?.items ?? []
  const items = foods.filter(f => draft.counts[f.id]).map(f => ({
    name: f.name, price: f.price, quantity: draft.counts[f.id],
  }))
  const count = items.reduce((total, i) => total + i.quantity, 0)
  const total = items.reduce((sum, i) => sum + i.price * i.quantity, 0)
  const checkout = useMutation({
    retry: false,
    mutationFn: (attempt: NonNullable<Draft['attempt']>) => client.request<Order>('/api/orders', {
      method: 'POST', body: attempt.body,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
    }),
    onSuccess: order => {
      save({ counts: {} })
      placed(order)
    },
    onError: error => {
      if (error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status)) save({ counts: draft.counts })
    },
    onSettled: () => { busy.current = false },
  })
  function submit() {
    if (busy.current || !count) return
    const attempt = draft.attempt ?? {
      key: crypto.randomUUID(),
      body: JSON.stringify({ restaurant_id: restaurant.id, items, delivery_location: drop }),
    }
    busy.current = true
    save({ ...draft, attempt })
    checkout.mutate(attempt)
  }
  function change(id: string, quantity: number) {
    if (busy.current || draft.attempt) return
    checkout.reset()
    save({ counts: { ...draft.counts, [id]: quantity } })
  }
  function controls(f: Food) {
    const n = draft.counts[f.id] || 0
    return n ? <div className="quantity">
      <button disabled={!!draft.attempt} aria-label={'Decrease ' + f.name} onClick={() => change(f.id, n - 1)}><Minus size={16}/></button>
      <b>{n}</b>
      <button disabled={!!draft.attempt || n >= 100} aria-label={'Increase ' + f.name} onClick={() => change(f.id, n + 1)}><Plus size={16}/></button>
    </div> : <button disabled={!!draft.attempt} aria-label={'Add ' + f.name} className="add" onClick={() => change(f.id, 1)}>Add <Plus size={16}/></button>
  }
  if (menu.isPending) return <p role="status">Loading menu…</p>
  if (menu.error || !foods.length) return <p role="alert">Menu unavailable. <button onClick={() => menu.refetch()}>Retry</button></p>
  return <div className="shop-grid">
    <section className="foods" aria-label="Menu">
      {foods.map(f => <article key={f.id} className="dish">
        <img alt="" src={'/' + f.id + '.svg'} width="400" height="210"/>
        <div className="dish-info">
          <h3>{f.name}</h3><p>{f.description}</p>
          <div className="row"><strong>{money(f.price)}</strong>{controls(f)}</div>
        </div>
      </article>)}
    </section>
    <aside className="panel cart" id="cart">
      <div className="row"><h2>Your cart</h2><span className="pill" aria-live="polite">{count} {count === 1 ? 'item' : 'items'}</span></div>
      {!count && <div className="empty-cart"><ShoppingBag size={36}/><h3>Your cart is empty</h3><p>Add a dish from the menu to get started.</p></div>}
      {foods.filter(f => draft.counts[f.id]).map(f => <div className="cart-line" key={f.id}>
        <div className="row"><b>{f.name}</b><strong>{money(f.price * draft.counts[f.id])}</strong></div>
        <div className="row">{controls(f)}<button aria-label={'Remove ' + f.name} disabled={!!draft.attempt} onClick={() => change(f.id, 0)}><Trash2 size={17}/></button></div>
      </div>)}
      <div className="drop"><MapPin size={19}/><div><b>Demo delivery location</b><p>{coords(drop)}</p></div></div>
      <div className="row total"><b>Total</b><strong>{money(total)}</strong></div>
      {!saved && <p role="alert">Cart storage unavailable. Stay on this page to retry safely.</p>}
      {checkout.error && <p role="alert">{checkout.error.message}</p>}
      {draft.attempt && !checkout.isPending && <p>Order confirmation pending. Retry to recover the same order.</p>}
      <button className="action submit" disabled={!count || checkout.isPending} onClick={submit}>
        {checkout.isPending ? 'Placing order…' : draft.attempt ? 'Retry checkout' : 'Place order'} <ArrowRight size={18}/>
      </button>
    </aside>
    {count > 0 && <a className="action cart-link" href="#cart">View cart · {count} · {money(total)}</a>}
  </div>
}
