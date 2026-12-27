import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Play, Square } from 'lucide-react'
import { label, type Client } from '../customer/model'
import type { Profile } from '../rider/data'
import { Run, type Mode, type Report } from './runner'
import './lab.css'

const scenarios = {
  repeat:['Idempotency protection','Five identical concurrent requests should return one order ID. The shared key lets the API recognize retries.'],
  invalid:['Invalid transition','A restaurant cannot skip acceptance. PLACED → READY should return INVALID_TRANSITION and leave the order unchanged.'],
  payment:['Payment protection','Acceptance should fail with PAYMENT_REQUIRED until the customer pays. The same restaurant then retries.'],
  rotation:['Offer rotation','The first offer should expire and rotate to the other rider. Both stay online through the real offer window.'],
  capacity:['Rider capacity','With Rider 2 offline, a third order should wait until Rider 1 frees one of two slots.'],
  race:['Concurrent acceptance','One rider accepts one offer twice concurrently. Both calls should succeed with a single workload increase. No second rider competes.'],
} as const

function Console({ report, riders }: { report:Report; riders:Profile[] }) {
  const {orders,stage,elapsed,result,activity,notes,mode} = report
  return <div className="lab-console">
    <div className="op-line"><strong role="status" data-result={result}>{result}</strong>
      {mode==='delivery'?'Live delivery':scenarios[mode][0]} · {elapsed}s
      {stage!==result && <b>{stage}</b>}
      {report.remaining!==undefined && <b>Estimated offer time left · {report.remaining}s</b>}
    </div>
    <div className="op-line">Created {orders.length} · Paid {orders.filter(o=>o.payment_status==='PAID').length} · Assigned {orders.filter(o=>o.rider_id).length} · Delivered {orders.filter(o=>o.status==='DELIVERED').length}</div>
    {result==='Running' && <div className="op-line">Overview {riders.map((r,i)=><b key={r.id}>Rider {i+1} · {r.active_orders}/{r.capacity} active</b>)}</div>}
    {orders.map(o=><div key={o.id}><code>{o.id}</code> · {label(o.status)} / {label(o.payment_status)}</div>)}
    <ul>{notes.map((n,i)=><li key={i}>{n}</li>)}</ul>
    <details><summary>Browser API activity ({activity.length})</summary>
      <p>Latest first · Browser timings and responses, separate from backend events.</p>
      <div>{activity.map((line,i)=><code key={activity.length-i}>{line}</code>)}</div>
    </details>
  </div>
}

export function Lab({client,riderIds,sessionId,riders}:{
  client:Client; riderIds:string[]; sessionId:string; riders:Profile[]
}) {
  const [count,setCount] = useState<1|3|5>(3)
  const [report,setReport] = useState<Report>()
  const consoleTop = useRef<HTMLDivElement>(null)
  const current = useRef<Run|null>(null)
  const cache = useQueryClient()
  useEffect(()=>()=>{current.current?.dispose();current.current=null},[])
  const running = report?.result==='Running'
  async function start(mode:Mode) {
    if (current.current) return
    consoleTop.current?.focus()
    const run = new Run(mode,client,riderIds,sessionId,setReport)
    current.current = run
    try {
      await run.execute(count)
    } finally {
      if (current.current===run) {
        current.current=null
        void cache.invalidateQueries({queryKey:['admin']})
      }
    }
  }
  return <section className="lab">
    <div className="label">Engineering lab · Current demo session</div>
    <h2>Run Live Demo</h2>
    <p>Customer, restaurant and rider accounts perform real demo actions. Admin stays read-only. Accelerated prep (0.7s) and travel (0.8s per leg) use normal dispatch timing.</p>
    <div className="op-line" ref={consoleTop} tabIndex={-1}>
      <select aria-label="Demo orders" disabled={running} value={count} onChange={e=>setCount(Number(e.target.value) as 1|3|5)}>
        <option value="1">1 order · Quick demo</option><option value="3">3 orders · Multiple deliveries</option>
        <option value="5">5 orders · Dispatch and capacity</option>
      </select>
      {running ? <button className="action" onClick={()=>current.current?.cancel()}><Square size={15}/> Stop Demo</button> :
        <button className="action" onClick={()=>start('delivery')}><Play size={16}/> Run Live Demo</button>}
    </div>
    <p>Two-minute limit. Stopping or leaving ends automation. Submitted operations can still finish and are not rolled back.</p>
    {report && <Console report={report} riders={riders}/>}
    <h3>Engineering scenarios</h3>
    <div className="lab-cards">{(Object.keys(scenarios) as (keyof typeof scenarios)[]).map(key=>
      <div key={key}><b>{scenarios[key][0]}</b><p>{scenarios[key][1]}</p>
        <button data-mode={key} disabled={running} onClick={()=>start(key)}>Run scenario →</button>
      </div>)}</div>
  </section>
}
