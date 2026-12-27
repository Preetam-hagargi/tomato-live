import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { MessageCircle, Send } from 'lucide-react'
import { post } from './model'
import type { Client } from './model'

type Answer = { order_id: string; answer: string; mode: 'template' | 'llm' }
const suggestions = ['Where is my order?', 'When will my order arrive?', 'Why is my order delayed?', 'What is my payment status?']

export function Support({ client, id }: { client: Client; id: string }) {
  const [text, setText] = useState('')
  const [chat, setChat] = useState<(Answer & { question: string })[]>([])
  const ask = useMutation({
    mutationFn: (question: string) => client.request<Answer>('/api/support/ask', post({ order_id: id, question })),
    onSuccess: (reply, question) => {
      setChat(previous => [...previous, { ...reply, question }])
      setText('')
    },
  })
  return <section className="panel support">
    <h2 className="flex gap-2 items-center"><MessageCircle size={23}/>Order support</h2>
    <div role="log">
      {chat.map((turn,i) => <article key={i}>
        <b>{turn.question}</b>
        <p>{turn.answer}</p>
        <small>{turn.mode === 'llm' ? 'LLM-based support' : 'Template-based support'}</small>
      </article>)}
      {ask.isPending && <p>Checking your order…</p>}
    </div>
    {ask.error && <p role="alert">{ask.error.message} <button onClick={() => ask.mutate(ask.variables)}>Retry</button></p>}
    <div className="suggestions">
      {suggestions.map(q => <button key={q} disabled={ask.isPending} onClick={() => ask.mutate(q)}>{q}</button>)}
    </div>
    <form onSubmit={e => { e.preventDefault(); if (text.trim() && !ask.isPending) ask.mutate(text.trim()) }}>
      <input aria-label="Order question" placeholder="Ask about this order…" value={text} maxLength={500}
        disabled={ask.isPending} onChange={e => setText(e.target.value)}/>
      <button aria-label="Send question" className="action" disabled={!text.trim() || ask.isPending}><Send size={18}/></button>
    </form>
  </section>
}
