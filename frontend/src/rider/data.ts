import { ApiError } from '../api/client'
import type { Client, HistoryPage, Order, Point, Position } from '../customer/model'

export type Profile = {
  id: string
  capacity: number
  active_orders: number
  pending_offers: number
  available_capacity: number
  location: Position | null
  online: boolean
}
export type Offer = {
  offer_id: string
  order_id: string
  pickup_location: Point
  delivery_location: Point
  created_at: string
  expires_at: string
}
export type TimedOffer = Offer & { deadline: number }
export type Decision = { type: 'accept' | 'reject'; offer: TimedOffer }
  | { type: 'pickup' | 'deliver'; order: Order }

export async function readOffers(client: Client, id: string, signal: AbortSignal, previous: TimedOffer[] = []) {
  const start = performance.now()
  const result = await client.request<{ offers: Offer[]; server_time: string }>(
    `/api/riders/${id}/offers`, { signal })
  // Estimate transit time using half the round trip. A later poll can only
  // shorten an existing deadline, regardless of the device's wall clock.
  const midpoint = (start + performance.now()) / 2
  return result.offers.map(offer => {
    const prior = previous.find(item => item.offer_id === offer.offer_id)
    const deadline = midpoint + (Date.parse(offer.expires_at) - Date.parse(result.server_time))
    return { ...offer, deadline: Math.min(prior?.deadline ?? Infinity, deadline) }
  })
}

export async function readOrders(client: Client, id: string, signal: AbortSignal) {
  const assigned = new Map<string, Order>()
  for (let offset = 0; ; offset += 20) {
    const page = await client.request<HistoryPage>(`/api/orders?limit=20&offset=${offset}`, { signal })
    for (const order of page.orders) if (order.rider_id === id) assigned.set(order.id, order)
    if (!page.has_more) return [...assigned.values()]
    if (!page.orders.length) throw new Error('Incomplete delivery history.')
  }
}

export function errorText(error: unknown) {
  if (error instanceof ApiError) {
    const messages: Record<string, string> = {
      OFFER_EXPIRED: 'This offer has expired.',
      OFFER_UNAVAILABLE: 'This offer is no longer available.',
      CAPACITY_EXCEEDED: 'You have reached your delivery capacity.',
      INVALID_TRANSITION: 'The order has changed. Check its latest status.',
      NOT_FOUND: 'This order or offer is unavailable.',
    }
    return messages[error.code] ?? error.message
  }
  return 'Unable to confirm the update. Refresh to check your current workload.'
}

export function isActive(order: Order) {
  return order.status === 'READY' || order.status === 'PICKED_UP'
}
