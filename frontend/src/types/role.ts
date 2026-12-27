import type { LucideIcon } from 'lucide-react'

export interface Role {
  identity: 'customer' | 'restaurant' | 'rider' | 'demo_admin'
  name: string
  path: string
  icon: LucideIcon
  description: string
  preview: string
}
