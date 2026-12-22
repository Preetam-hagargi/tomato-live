export const TRANSITIONS = {
 PLACED: ['ACCEPTED', 'CANCELLED'],
 ACCEPTED: ['READY', 'CANCELLED'],
 READY: ['PICKED_UP', 'CANCELLED'],
 PICKED_UP: ['DELIVERED'],
 DELIVERED: [],
 CANCELLED: [],
};
export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;
export function roleMayRequest(role, from, to) {
 if (role === 'admin') return true;
 if (role === 'restaurant') return ['ACCEPTED', 'READY', 'CANCELLED'].includes(to);
 if (role === 'rider') return ['PICKED_UP', 'DELIVERED'].includes(to);
 // Customers can cancel only before the food is ready.
 if (role === 'customer') {
 return to === 'CANCELLED' && ['PLACED', 'ACCEPTED', 'CANCELLED'].includes(from);
 }
 return false;
}