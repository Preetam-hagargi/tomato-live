import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { post } from '../customer/model'
import type { Client, Order, Point, Restaurant } from '../customer/model'
import { errorText, isActive, readOffers, readOrders } from './data'
import type { Decision, Profile, TimedOffer } from './data'

function subscribe(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

type Target = { label: string; point: Point; orderId?: string }
export const pickup = (order: Order): Target => ({
  label: 'Restaurant', point: order.pickup_location, orderId: order.id,
})
export const drop = (order: Order): Target => ({
  label: 'Drop-off', point: order.delivery_location, orderId: order.id,
})

export function useRider(client: Client, id: string, restaurantId: string) {
  const cache = useQueryClient()
  const visible = useSyncExternalStore(subscribe, () => !document.hidden)
  const [sharing, setSharing] = useState(false)
  const [auto, setAuto] = useState(false)
  const [target, setTarget] = useState<Target | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const lock = useRef(false)
  const position = useRef<Point | null>(null)

  const restaurant = useQuery({
    queryKey: ['pickup', restaurantId],
    queryFn: async ({ signal }) => {
      const result = await client.request<{ restaurants: Restaurant[] }>('/api/restaurants', { signal })
      const found = result.restaurants.find(r => r.id === restaurantId)
      if (!found) throw new Error('Restaurant unavailable.')
      return found
    },
  })
  const profile = useQuery({
    queryKey: ['partner', id, 'profile'],
    queryFn: ({ signal }) => client.request<Profile>('/api/riders/me', { signal }),
    refetchInterval: visible ? 6000 : false,
  })
  const offers = useQuery({
    queryKey: ['partner', id, 'offers'],
    queryFn: ({ signal, queryKey }) => readOffers(client, id, signal, cache.getQueryData(queryKey)),
    refetchInterval: visible && (sharing || profile.data?.online) ? 2000 : false,
  })
  const orders = useQuery({
    queryKey: ['partner', id, 'orders'],
    queryFn: ({ signal }) => readOrders(client, id, signal),
    refetchInterval: visible ? 8000 : false,
  })

  const refresh = useCallback(async () => {
    await cache.cancelQueries({ queryKey: ['partner', id] })
    await cache.invalidateQueries({ queryKey: ['partner', id] })
  }, [cache, id])

  const act = useCallback(async (decision: Decision, signal?: AbortSignal) => {
    if (lock.current || signal?.aborted) return
    lock.current = true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if ('offer' in decision) {
        const { offer } = decision
        if (offer.deadline <= performance.now()) {
          setMessage('Offer expired. Refreshing offers…')
        } else {
          const result = await client.request<{ accepted?: boolean; rejected?: boolean }>(
            `/api/riders/${id}/offers/${offer.offer_id}/${decision.type}`, { method: 'POST', signal })
          if (result.accepted) setMessage('Offer accepted. Delivery assigned.')
          if (result.rejected) setMessage('Offer rejected.')
        }
      } else {
        const { order, type } = decision
        const expected = type === 'pickup' ? 'READY' : 'PICKED_UP'
        if (order.rider_id !== id || order.status !== expected) return
        const result = await client.request<Order>(`/api/orders/${order.id}/status`, {
          ...post({ status: type === 'pickup' ? 'PICKED_UP' : 'DELIVERED' }), signal,
        })
        setMessage(result.status === 'DELIVERED' ? 'Delivery completed.' : 'Pickup confirmed.')
      }
      await refresh()
      if (signal && cache.getQueriesData({ queryKey: ['partner', id] }).some(([key]) =>
        cache.getQueryState(key)?.error)) throw new Error()
    } catch (cause) {
      if (!signal?.aborted) {
        setError(errorText(cause))
        setAuto(false)
      }
      await refresh()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }, [cache, client, id, refresh])

  const origin = restaurant.data?.pickup_location
  useEffect(() => {
    if (!sharing || !visible || !origin) return
    const start = { lat: origin.lat - 0.003, lng: origin.lng - 0.003 }
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    let lastPing = 0
    let leg: { key: string; from: Point; step: number } | undefined
    const current = () => cache.getQueryData<Profile>(['partner', id, 'profile'])

    async function send(point: Point) {
      const body = { lat: point.lat, lng: point.lng }
      await client.request(`/api/riders/${id}/location`, { ...post(body), signal })
      position.current = body
      lastPing = performance.now()
      await cache.invalidateQueries({ queryKey: ['partner', id, 'profile'] })
      signal.throwIfAborted()
    }

    async function tick() {
      if (signal.aborted || document.hidden) return
      if (!position.current) {
        position.current = current()?.location ?? start
      }
      if (!lastPing) await send(position.current)
      if (signal.aborted || lock.current) return
      if (auto && cache.getQueriesData({ queryKey: ['partner', id] }).some(([key]) =>
        cache.getQueryState(key)?.error)) throw new Error()
      const profile = current()
      const list = cache.getQueryData<Order[]>(['partner', id, 'orders'])
      const inbox = cache.getQueryData<TimedOffer[]>(['partner', id, 'offers'])
      const eligible = inbox?.find(offer => offer.deadline > performance.now())
      // The server already reserves pending offers in available_capacity.
      // Do not exclude an offer just because it reserved the final slot.
      if (auto && eligible && profile && profile.active_orders < profile.capacity) {
        await act({ type: 'accept', offer: eligible }, signal)
        return
      }

      // Finish the oldest active delivery before moving toward the next.
      const job = list?.filter(isActive).at(-1)
      const destination = auto
        ? job && (job.status === 'READY' ? pickup(job) : drop(job))
        : target
      if (!destination) {
        leg = undefined
        if (performance.now() - lastPing >= 15000) await send(position.current)
        return
      }
      if (!auto && !list?.some(o => o.id === destination.orderId && isActive(o))) {
        setTarget(null)
        return
      }
      const key = destination.orderId + destination.label
      if (leg?.key !== key) leg = { key, from: position.current, step: 0 }
      const fraction = ++leg.step / 5
      const { from } = leg
      const { point } = destination
      await send(fraction === 1 ? point : {
        lat: from.lat + (point.lat - from.lat) * fraction,
        lng: from.lng + (point.lng - from.lng) * fraction,
      })
      if (fraction < 1 || signal.aborted) return
      leg = undefined
      if (auto && job) {
        const fresh = await client.request<Order>(`/api/orders/${job.id}`, { signal })
        if (fresh.rider_id !== id || fresh.status !== job.status) {
          await refresh()
          throw new Error('Assignment changed')
        }
        await act({ type: fresh.status === 'READY' ? 'pickup' : 'deliver', order: fresh }, signal)
      } else {
        setMessage('Reached the simulated destination.')
        setTarget(null)
      }
    }

    // A single serial loop owns pings, movement and automated mutations.
    async function run() {
      try {
        await tick()
        if (!signal.aborted) timer = window.setTimeout(run, 1000)
      } catch (cause) {
        if (!signal.aborted) {
          setError(errorText(cause))
          setSharing(false)
          setTarget(null)
          setAuto(false)
        }
      }
    }
    timer = window.setTimeout(run, 0)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [act, auto, cache, client, id, origin, refresh, sharing, target, visible])

  function availability(on: boolean) {
    setTarget(null)
    setAuto(false)
    setSharing(on)
    setError('')
    setMessage('')
    if (!on) position.current = null
    void refresh()
  }
  function automate() {
    setTarget(null)
    setError('')
    setMessage('')
    setSharing(true)
    setAuto(!auto)
  }
  function manual(decision: Decision) {
    if (auto || lock.current) return
    setTarget(null)
    void act(decision)
  }
  return { restaurant, profile, orders, offers, visible, sharing, auto, busy, message, error,
    target, setTarget, refresh, availability, automate, manual }
}
