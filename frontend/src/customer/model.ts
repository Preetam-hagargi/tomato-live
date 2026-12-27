import type { createClient } from '../api/client'

export type Client = ReturnType<typeof createClient>
export type Point = { lat: number; lng: number }
export type Restaurant = { id: string; name: string; pickup_location: Point }
export type Food = { id: string; name: string; description: string; price: number }
export const stages = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'] as const
export type Order = {
  id: string
  items: { name: string; quantity: number; price: number }[]
  total: number
  status: typeof stages[number] | 'CANCELLED'
  payment_status: 'PENDING' | 'PAID' | 'REFUND_REQUIRED'
  rider_id: string | null
  pickup_location: Point
  delivery_location: Point
  created_at: string
  accepted_at: string | null
  ready_at: string | null
  picked_up_at: string | null
  delivered_at: string | null
}
export type HistoryPage = { orders: Order[]; has_more: boolean }
export type Position = Point & { at: number }
export type Snapshot = Order & { eta_seconds: number | null; rider_location: Position | null }

export const done = (order: Order) => ['CANCELLED', 'DELIVERED'].includes(order.status)
export const label = (text: string) => text.replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase())
export const money = (value: number) => value.toLocaleString('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0,
})
export const time = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
export const coords = (point: Point) => point.lat.toFixed(4) + ', ' + point.lng.toFixed(4)
export const summary = (o: Order) => o.items.map(i => i.quantity + ' × ' + i.name).join(', ')
export const post = (data: unknown) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})
