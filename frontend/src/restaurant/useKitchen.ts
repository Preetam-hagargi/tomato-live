import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import { post } from '../customer/model'
import type { Client, HistoryPage, Order } from '../customer/model'

export type Ticket = Order & { restaurant_id: string }
type Page = Omit<HistoryPage, 'orders'> & { orders: Ticket[] }
type Action = { busy?: boolean; error?: string }

function subscribe(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

export function nextStep(order: Ticket) {
  if (order.status === 'PLACED' && order.payment_status === 'PAID') return 'ACCEPTED'
  if (order.status === 'ACCEPTED') return 'READY'
  return null
}

async function loadBoard(client: Client, restaurant: string, signal: AbortSignal) {
  // Publish counts only after reading every page. De-duplicate page boundaries
  // if a new order arrives during offset pagination.
  const tickets = new Map<string, Ticket>()
  for (let offset = 0; ; offset += 20) {
    const page = await client.request<Page>(`/api/orders?limit=20&offset=${offset}`, { signal })
    for (const order of page.orders) {
      if (order.restaurant_id === restaurant) tickets.set(order.id, order)
    }
    if (!page.has_more) return [...tickets.values()]
    if (!page.orders.length) throw new Error('Incomplete order list. Refresh the kitchen.')
  }
}

export function useKitchen(client: Client, restaurant: string) {
  const cache = useQueryClient()
  const visible = useSyncExternalStore(subscribe, () => !document.hidden)
  const [auto, setAuto] = useState(false)
  const [actions, setActions] = useState<Record<string, Action>>({})
  const pending = useRef(new Map<string, { controller: AbortController; automatic: boolean }>())
  const board = useQuery({
    queryKey: ['kitchen', restaurant],
    queryFn: ({ signal }) => loadBoard(client, restaurant, signal),
    enabled: visible,
    refetchInterval: visible ? 4000 : false,
    refetchIntervalInBackground: false,
    retry: false,
  })

  useEffect(() => {
    const requests = pending.current
    return () => {
      requests.forEach(({ controller }) => controller.abort())
      requests.clear()
    }
  }, [])

  const stopAutomation = useCallback(() => {
    pending.current.forEach(({ automatic, controller }) => {
      if (automatic) controller.abort()
    })
  }, [])

  useEffect(() => {
    if (!visible || !auto) stopAutomation()
  }, [visible, auto, stopAutomation])

  const advance = useCallback(async (id: string, status: ReturnType<typeof nextStep>, automatic: boolean) => {
    const key = ['kitchen', restaurant]
    const current = cache.getQueryData<Ticket[]>(key)?.find(o => o.id === id)
    if (!status || !current || nextStep(current) !== status || current.restaurant_id !== restaurant
      || pending.current.has(id) || document.hidden) return
    const controller = new AbortController()
    pending.current.set(id, { controller, automatic })
    setActions(previous => ({ ...previous, [id]: { busy: true } }))
    let error: string | undefined
    try {
      const confirmed = await client.request<Ticket>(`/api/orders/${id}/status`, {
        ...post({ status }), signal: controller.signal,
      })
      if (confirmed.id !== id || confirmed.restaurant_id !== restaurant) throw new Error('Unexpected order')
      await cache.cancelQueries({ queryKey: key })
      if (!controller.signal.aborted) {
        cache.setQueryData<Ticket[]>(key, list => list?.map(o => o.id === id ? confirmed : o))
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = cause instanceof ApiError && cause.status === 409
          ? 'Order changed. Check its latest status.'
          : 'Update not confirmed. Check the order and retry manually.'
      }
    } finally {
      pending.current.delete(id)
      setActions(previous => ({ ...previous, [id]: { error } }))
      void cache.invalidateQueries({ queryKey: key })
    }
  }, [cache, client, restaurant])

  return { board, visible, auto, actions, advance, toggle: () => {
    if (auto) stopAutomation()
    setAuto(!auto)
  } }
}

export type Advance = ReturnType<typeof useKitchen>['advance']

// One mounted timer per eligible ticket. Polling an unchanged ticket does not
// restart the delay, and a failed action stays manual until explicitly retried.
export function AutoStep({ ticket, advance }: { ticket: Ticket; advance: Advance }) {
  const { id } = ticket
  const next = nextStep(ticket)
  useEffect(() => {
    const timer = window.setTimeout(() => void advance(id, next, true), next === 'READY' ? 5000 : 0)
    return () => clearTimeout(timer)
  }, [id, next, advance])
  return null
}
