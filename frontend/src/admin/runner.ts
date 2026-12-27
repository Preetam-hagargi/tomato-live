import { ApiError } from '../api/client'
import { done, post, type Client, type Food, type Order, type Point, type Restaurant } from '../customer/model'
import type { Offer, Profile } from '../rider/data'
import type { Identity } from '../types/session'
import type { Overview } from './Admin'

export type Mode = 'delivery' | 'repeat' | 'invalid' | 'payment' | 'rotation' | 'capacity' | 'race'
type Result = 'Running' | 'Cancelled' | 'Inconclusive' | 'Failed' | 'Passed'
type Rider = 'rider1' | 'rider2'
type Ticket = Offer & { actor: Rider; deadline: number }
const actors: Rider[] = ['rider1','rider2']
class Uncertain extends Error {}
class Failure extends Error {}
function verify(condition: unknown, message: string) {
  if (!condition) throw new Failure(message)
}

function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve,reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    },ms)
    function stop() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort',stop,{ once:true })
  })
}

// Wait for every sibling before reconciling failed or interrupted batches.
async function batch<T>(tasks: Promise<T>[]) {
  const results = await Promise.allSettled(tasks)
  return results.map(r => {
    if (r.status === 'rejected') throw r.reason
    return r.value
  })
}

export type Report = {
  mode: Mode; stage: string; result: Result; elapsed: number
  orders: Order[]; notes: string[]; activity: string[]; expires?: number; remaining?: number
}

export class Run {
  private stop = new AbortController()
  private lifetime = new AbortController()
  private signal = AbortSignal.any([this.stop.signal,this.lifetime.signal])
  private started = performance.now()
  private orders = new Map<string,Order>()
  private positions = new Map<Rider,Point>()
  private lastPing = 0
  private kitchen!: Restaurant
  private menu!: Food[]
  private baseline?: Overview
  private report: Report
  private draining = false
  private timedOut = false
  private attempts = 0
  private client: Client
  private ids: string[]
  private session: string
  private emit: (report: Report) => void

  constructor(mode: Mode, client: Client, ids: string[], session: string, emit: (report: Report) => void) {
    this.client = client
    this.ids = ids
    this.session = session
    this.emit = emit
    this.report = { mode, stage:'Checking session', result:'Running', elapsed:0, orders:[], notes:[], activity:[] }
  }
  dispose() { this.lifetime.abort() }
  cancel() {
    this.stop.abort()
    this.update('Stopping · checking server state')
  }
  private update(stage = this.report.stage) {
    if (this.lifetime.signal.aborted) return
    this.report = { ...this.report, stage, orders:[...this.orders.values()],
      remaining:this.report.expires ? Math.max(0,Math.ceil((this.report.expires-performance.now())/1000)) : undefined,
      elapsed:Math.floor((performance.now()-this.started)/1000) }
    this.emit(this.report)
  }
  private note(text: string) {
    this.report.notes = [...this.report.notes,text]
    this.update()
  }
  private async request<T>(actor: Identity, path: `/api/${string}`, options: RequestInit = {}) {
    const write = options.method === 'POST'
    if (write && (actor === 'demo_admin' || this.draining)) throw new Failure('Write blocked')
    const scope = this.draining ? this.lifetime.signal : this.signal
    scope.throwIfAborted()
    // Stop prevents new writes. Give submitted writes a bounded window to settle.
    const timeout = AbortSignal.timeout(this.draining ? 4000 : 10000)
    const signal = AbortSignal.any([write ? this.lifetime.signal : scope, timeout])
    const start = performance.now()
    let status = 0
    let code = ''
    try {
      return await this.client.request<T>(path,{ ...options,signal },actor,n => { status=n })
    } catch (e) {
      if (e instanceof ApiError) {
        status = e.status
        code = /^[A-Z0-9_]{1,64}$/.test(e.code) ? e.code : 'API_ERROR'
      } else code = timeout.aborted ? 'TIMEOUT' : 'INTERRUPTED'
      if (timeout.aborted) throw new Uncertain('Request timed out. Check the order explorer for late changes.')
      throw e
    } finally {
      const line = [options.method ?? 'GET',path,actor,status || 'No response',Math.round(performance.now()-start)+'ms',code].join(' ')
      this.report.activity = [line,...this.report.activity]
      this.update()
    }
  }
  private async overview() {
    const data = await this.request<Overview>('demo_admin','/api/demo/admin/overview')
    verify(data.session_id === this.session && data.scope === 'demo_session','Unexpected session')
    return data
  }
  private async setup() {
    const data = await this.overview()
    const active = data.orders.total-data.orders.delivered-data.orders.by_status.CANCELLED
    if (active || data.offers.PENDING || data.riders.some(r=>r.active_orders || r.pending_offers))
      throw new Uncertain('Finish active orders and offers or choose Start New Demo.')
    if (this.report.mode === 'capacity' && data.riders.some(r=>r.id===this.ids[1] && r.online))
      throw new Uncertain('Wait for Rider 2’s location to expire or choose Start New Demo.')
    this.baseline = data
    const restaurants = await this.request<{restaurants:Restaurant[]}>('customer','/api/restaurants')
    this.kitchen = restaurants.restaurants[0]
    if (!this.kitchen) throw new Uncertain('Restaurant unavailable')
    this.menu = (await this.request<{items:Food[]}>('customer',`/api/restaurants/${this.kitchen.id}/menu`)).items
    if (!this.menu.length) throw new Uncertain('Menu unavailable')
  }
  private save(order: Order) {
    this.orders.set(order.id,order)
    this.update()
    return order
  }
  private async create(key = crypto.randomUUID(), index = 0) {
    if (++this.attempts > 5) throw new Failure('Order limit reached')
    const {name,price} = this.menu[index%this.menu.length]
    const {lat,lng} = this.kitchen.pickup_location
    const body = { restaurant_id:this.kitchen.id, items:[{ name,price,quantity:1 }],
      delivery_location:{lat:lat+.004+index*.001,lng:lng+.005} }
    return this.save(await this.request<Order>('customer','/api/orders',{
      ...post(body), headers:{'Content-Type':'application/json','Idempotency-Key':key},
    }))
  }
  private async read(id:string) {
    return this.save(await this.request<Order>('customer',`/api/orders/${id}`))
  }
  private async transition(id:string, status:Order['status'], actor: 'restaurant' | Rider = 'restaurant') {
    const order = this.save(await this.request<Order>(actor,`/api/orders/${id}/status`,post({status})))
    verify(order.status===status,'Unexpected order status')
    return order
  }
  private async pay(id:string) {
    const payment = await this.request<{payment_status:string}>('customer',`/api/demo/orders/${id}/pay`,post({}))
    verify(payment.payment_status==='PAID','Payment was not confirmed')
    this.save({...this.orders.get(id)!,payment_status:'PAID'})
  }
  private async prepare(index:number) {
    this.update('Placing and paying · order '+(index+1))
    const {id} = await this.create(undefined,index)
    await this.pay(id)
    await this.transition(id,'ACCEPTED')
    this.update('Preparing · order '+(index+1))
    await pause(700,this.signal)
    await this.transition(id,'READY')
    return id
  }
  private id(actor:Rider) { return this.ids[actors.indexOf(actor)] }
  private profile(actor:Rider) { return this.request<Profile>(actor,'/api/riders/me') }
  private async locate(actor:Rider,point:Point) {
    await this.request(actor,`/api/riders/${this.id(actor)}/location`,post(point))
    this.positions.set(actor,point)
  }
  private async ping() {
    const {lat,lng} = this.kitchen.pickup_location
    const eligible = this.report.mode==='capacity' ? actors.slice(0,1) : actors
    await batch(eligible.map((actor,i)=>this.locate(actor,this.positions.get(actor) ?? {lat:lat+.001*(i+1),lng})))
    this.lastPing = performance.now()
  }
  private async tickets(actor:Rider) {
    const response = await this.request<{offers:Offer[];server_time:string}>(actor,`/api/riders/${this.id(actor)}/offers`)
    return response.offers.filter(o=>this.orders.has(o.order_id)).map(o=>({...o,actor,
      deadline:performance.now()+Date.parse(o.expires_at)-Date.parse(response.server_time)}))
  }
  private async waitOffer(ids:string[], skip?:string) {
    const end = performance.now() + (skip ? 55000 : 30000)
    while (performance.now()<end) {
      if (performance.now()-this.lastPing>12000) await this.ping()
      const offers = (await batch(actors.map(a=>this.tickets(a)))).flat()
      const ticket = offers.find(t=>ids.includes(t.order_id) && t.offer_id!==skip)
      if (ticket) return ticket
      await pause(1100,this.signal)
    }
    throw new Uncertain('No eligible new offer observed within the time limit.')
  }
  private async accept(t:Ticket) {
    const result = await this.request<{order_id:string;accepted:boolean}>(t.actor,
      `/api/riders/${this.id(t.actor)}/offers/${t.offer_id}/accept`,post({}))
    verify(result.accepted && result.order_id===t.order_id,'Acceptance was not confirmed')
    return result.order_id
  }
  private async move(actor:Rider,to:Point) {
    const from = this.positions.get(actor)!
    for (const fraction of [.5,1]) {
      await pause(400,this.signal)
      await this.locate(actor,{lat:from.lat+(to.lat-from.lat)*fraction,lng:from.lng+(to.lng-from.lng)*fraction})
    }
  }
  private async deliver(t:Ticket) {
    const {actor,order_id:id} = t
    this.update(actor+' · travelling to pickup')
    await this.move(actor,t.pickup_location)
    await this.transition(id,'PICKED_UP',actor)
    this.update(actor+' · delivering')
    await this.move(actor,t.delivery_location)
    await this.transition(id,'DELIVERED',actor)
    verify((await this.read(id)).status==='DELIVERED','Delivery verification failed')
  }
  private async dispatch(count:number) {
    const mode = this.report.mode
    await this.ping()
    const waiting:string[] = []
    for (let i=0;i<count;i++) waiting.push(await this.prepare(i))
    const queues: Record<Rider,Ticket[]> = {rider1:[],rider2:[]}
    while (waiting.length) {
      // Drain up to four reservations before the fifth order needs a free slot.
      const size = Math.min(waiting.length,mode==='capacity' ? 2 : 4)
      for (let i=0;i<size;i++) {
        this.update('Waiting for dispatch')
        let t = await this.waitOffer(waiting)
        if (mode==='rotation') {
          this.note('First offer · '+t.actor+' · expires '+new Date(t.expires_at).toLocaleTimeString())
          this.report.expires = t.deadline
          this.update('Waiting for expiry and rotation')
          const next = await this.waitOffer(waiting,t.offer_id)
          this.report.expires = undefined
          const data = await this.overview()
          const delta = data.offers.EXPIRED-this.baseline!.offers.EXPIRED
          this.note('Expired count change +'+delta+' · next offer '+next.actor)
          verify(delta===1 && next.actor!==t.actor && !(await this.tickets(t.actor)).some(o=>o.offer_id===t.offer_id),
            'Expiry and rotation were not both confirmed')
          t = next
        }
        if (mode==='capacity' && t.actor!=='rider1') throw new Uncertain('Rider 2 became eligible. Choose Start New Demo.')
        const ids = await batch(Array.from({length:mode==='race'?2:1},()=>this.accept(t)))
        const order = await this.read(t.order_id)
        verify(order.rider_id===this.id(t.actor),'Unexpected assignment')
        queues[t.actor].push(t)
        waiting.splice(waiting.indexOf(order.id),1)
        const p = await this.profile(t.actor)
        this.note(t.actor+' · '+p.active_orders+'/'+p.capacity+' active · '+ids.length+' acceptance response(s) for '+order.id)
        verify(p.active_orders===queues[t.actor].length && p.active_orders<=p.capacity,'Unexpected rider workload')
        if (mode==='race') verify((await this.overview()).offers.ACCEPTED===this.baseline!.offers.ACCEPTED+1,'Expected one accepted offer')
      }
      if (mode==='capacity' && waiting.length) {
        this.update('Checking the third order at full capacity')
        await pause(3500,this.signal)
        const p = await this.profile('rider1')
        const third = await this.read(waiting[0])
        const other = await this.profile('rider2')
        if (other.online || !p.online) throw new Uncertain('Rider availability changed')
        verify(p.capacity===2 && p.active_orders===2 && !p.pending_offers && !p.available_capacity &&
          third.status==='READY' && !third.rider_id && !(await this.tickets('rider1')).length,'Expected the third order to wait')
        this.note('Two active, zero free slots. Third order READY without an offer. Releasing one slot.')
        await this.deliver(queues.rider1.shift()!)
        continue
      }
      await batch(actors.map(async actor=>{
        for (const t of queues[actor]) await this.deliver(t)
        queues[actor] = []
      }))
    }
    verify(this.orders.size===count && [...this.orders.values()].every(o=>o.status==='DELIVERED'),'Missing completed delivery')
    this.note(count+' delivered · confirmed by order reads')
  }
  private async protection(mode:Mode) {
    if (mode==='repeat') {
      this.update('Submitting five requests with one key')
      const key = crypto.randomUUID()
      const results = await Promise.allSettled(Array.from({length:5},()=>this.create(key)))
      const ids = results.flatMap(r=>r.status==='fulfilled'?[r.value.id]:[])
      this.note('5 requests · '+ids.length+' successful · '+new Set(ids).size+' unique IDs · '+ids.join(' · '))
      verify(ids.length===5 && new Set(ids).size===1 && (await this.overview()).orders.total===this.baseline!.orders.total+1,
        'Expected five successes and one new order')
      return
    }
    const {id} = await this.create()
    const invalid = mode==='invalid'
    this.update(invalid?'Attempting PLACED → READY':'Attempting unpaid acceptance')
    try {
      await this.transition(id,invalid?'READY':'ACCEPTED')
      throw new Failure('Unexpectedly allowed transition')
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      const stored = await this.read(id)
      this.note(e.status+' · '+(/^[A-Z_]+$/.test(e.code)?e.code:'Unknown error')+' · stored '+stored.status+' / '+stored.payment_status)
      verify(e.status===409 && e.code===(invalid?'INVALID_TRANSITION':'PAYMENT_REQUIRED') &&
        stored.status==='PLACED' && stored.payment_status==='PENDING','Expected rejection and unchanged order')
    }
    if (!invalid) {
      await this.pay(id)
      await this.transition(id,'ACCEPTED')
      const stored = await this.read(id)
      verify(stored.status==='ACCEPTED' && stored.payment_status==='PAID','Paid acceptance not confirmed')
      this.note('After payment · PAID / ACCEPTED')
    }
  }
  private async reconcile() {
    this.draining = true
    this.update('Checking remaining work')
    try {
      const [page,data] = await Promise.allSettled([
        this.request<{orders:Order[]}>('customer','/api/orders?limit=20&offset=0'),this.overview(),
      ])
      if (page.status==='fulfilled') for (const o of page.value.orders) if (this.orders.has(o.id)) this.save(o)
      if (data.status==='rejected') throw new Uncertain()
      const {orders,offers} = data.value
      this.note('Session snapshot · '+(orders.total-orders.delivered-orders.by_status.CANCELLED)+' unfinished orders · '+offers.PENDING+' pending offers. Check the explorer for late writes.')
    } catch {
      this.note('Could not confirm remaining orders or offers. Check the session overview.')
    }
  }
  async execute(count:1|3|5) {
    const mode = this.report.mode
    const timer = setTimeout(()=>{this.timedOut=true;this.stop.abort()},120000)
    const clock = setInterval(()=>this.update(),500)
    let result:Result = 'Passed'
    try {
      this.update()
      await this.setup()
      if (mode==='repeat'||mode==='invalid'||mode==='payment') await this.protection(mode)
      else await this.dispatch(mode==='delivery'?count:mode==='capacity'?3:1)
    } catch (e) {
      result = e instanceof Uncertain ? 'Inconclusive' : 'Failed'
      if (!this.signal.aborted) this.note(e instanceof Uncertain || e instanceof Failure ? e.message : 'Operation failed. See API activity.')
    } finally {
      clearTimeout(timer)
      clearInterval(clock)
      if (!this.signal.aborted) {
        for (const o of this.orders.values()) {
          if (done(o) || o.status==='PICKED_UP' || this.signal.aborted) continue
          try {
            await this.transition(o.id,'CANCELLED')
            this.note('Cancelled test order '+o.id)
          } catch {
            result = 'Inconclusive'
            this.note('Cleanup incomplete for '+o.id)
          }
        }
      }
      if (this.attempts && !this.lifetime.signal.aborted) await this.reconcile()
      if (this.stop.signal.aborted) result = this.timedOut?'Inconclusive':'Cancelled'
      this.report.result = result
      this.report.expires = undefined
      this.update(this.timedOut?'Run timed out':result)
    }
  }
}
