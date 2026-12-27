import { ShoppingBag, Store, Bike, ChartNoAxesCombined } from 'lucide-react'
import type { Role } from '../types/role'

export const roles: Role[] = [
  { name: 'Customer', path: '/customer', identity: 'customer', icon: ShoppingBag,
    description: 'Order food and track deliveries.',
    preview: 'Browse the menu, place an order and follow your rider on a live map.' },
  { name: 'Restaurant', path: '/restaurant', identity: 'restaurant', icon: Store,
    description: 'Manage and prepare incoming orders.',
    preview: 'Review incoming orders, check payment status and mark meals ready for pickup.' },
  { name: 'Rider', path: '/rider', identity: 'rider', icon: Bike,
    description: 'Accept offers and complete deliveries.',
    preview: 'Review delivery offers, manage your workload and confirm pickups and drop-offs.' },
  { name: 'Admin', path: '/admin', identity: 'demo_admin', icon: ChartNoAxesCombined,
    description: 'Explore backend operations and system performance.',
    preview: 'Explore dispatch decisions, payment verification and delivery performance.' },
]
