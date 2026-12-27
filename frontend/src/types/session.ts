export interface Actor {
  id: string
  token: string
}

export interface DemoSession {
  session_id: string
  expires_at: string
  customer: Actor
  restaurant: Actor
  riders: [Actor, Actor]
  demo_admin: Actor
}

export type Identity = 'customer' | 'restaurant' | 'demo_admin' | 'rider1' | 'rider2'
export type Rider = 0 | 1
