import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/client'
import { done } from './model'
import type { Client, HistoryPage, Order, Position, Snapshot } from './model'

// The server writes named JSON events and comment heartbeats, split across arbitrary chunks.
async function parse(body: ReadableStream<Uint8Array>, heartbeat: () => void,
  handle: (name: string, data: string) => boolean) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return
      heartbeat()
      buffer += decoder.decode(chunk.value, { stream: true })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        const lines = frame.split(/\r?\n/)
        const name = lines.find(line => line.startsWith('event:'))?.slice(6).trim()
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n')
        if (name && data && handle(name, data)) return
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function useTracking(client: Client, id: string, enabled: boolean) {
  const cache = useQueryClient()
  const [connection, setConnection] = useState('Connecting')
  const [eta, setEta] = useState<number | null>(null)
  const [location, setLocation] = useState<Position | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!location) return
    const timer = setTimeout(() => setLocation(null), Math.max(0, location.at + 60000 - Date.now()))
    return () => clearTimeout(timer)
  }, [location])

  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let delay = 1000
    let reconnect: number, idle: number
    let controller: AbortController
    function event(name: string, raw: string) {
      if (stopped) return true
      const data = JSON.parse(raw)
      if (name === 'snapshot' || name === 'status') {
        const order: Snapshot = data
        if (order.id !== id) throw new Error('Unexpected tracking order')
        cache.setQueryData(['order', id], order)
        cache.setQueriesData<HistoryPage>({ queryKey: ['history'] }, page => page && ({
          ...page, orders: page.orders.map(o => o.id === id ? order : o),
        }))
        setEta(order.eta_seconds)
        setLocation(order.rider_location)
        delay = 1000
        setConnection('Live')
        if (done(order)) {
          stopped = true
          return true
        }
      } else if (name === 'eta') {
        setEta(data.eta_seconds)
      } else if (name === 'location') {
        setLocation(data)
      }
      return false
    }
    async function connect() {
      controller = new AbortController()
      const heartbeat = () => {
        clearTimeout(idle)
        idle = window.setTimeout(() => controller.abort(), 35000)
      }
      heartbeat()
      try {
        await client.stream(`/api/orders/${id}/track`, controller.signal, body => parse(body, heartbeat, event))
      } catch (error) {
        if (stopped) return
        if (error instanceof ApiError && [401, 403, 404, 429].includes(error.status)) {
          setConnection('Paused')
          return
        }
      } finally {
        clearTimeout(idle)
      }
      if (stopped) return
      setConnection('Reconnecting')
      reconnect = window.setTimeout(connect, delay)
      delay = Math.min(delay * 2, 30000)
    }
    // Pub/Sub can miss an update even while SSE heartbeats keep arriving.
    // Reopen for a fresh snapshot if the durable record has moved ahead.
    const reconcile = window.setInterval(async () => {
      if (stopped || controller.signal.aborted) return
      const signal = controller.signal
      const current = cache.getQueryData<Order>(['order', id])
      if (!current) return
      try {
        const latest = await client.request<Order>(`/api/orders/${id}`, { signal })
        if (stopped || signal.aborted || cache.getQueryData(['order', id]) !== current) return
        if (current.status !== latest.status || current.payment_status !== latest.payment_status
          || current.rider_id !== latest.rider_id) {
          cache.setQueryData(['order', id], latest)
          void cache.invalidateQueries({ queryKey: ['history'] })
          controller.abort()
        }
      } catch { /* The active stream has its own reconnect and authorization handling. */ }
    }, 15000)
    void connect()
    return () => {
      clearInterval(reconcile)
      stopped = true
      controller.abort()
      clearTimeout(reconnect)
      clearTimeout(idle)
    }
  }, [cache, client, id, enabled, retry])

  return { connection, eta, location, resume: () => { setConnection('Connecting'); setRetry(n => n + 1) } }
}
