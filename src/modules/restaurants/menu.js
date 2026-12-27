import { AppError } from '../../lib/errors.js';

export const menu = [
 { id: 'masala-dosa', name: 'Masala Dosa', description: 'Crisp rice crepe with spiced potato filling.', price: 120 },
 { id: 'paneer-pizza', name: 'Paneer Pizza', description: 'Paneer, peppers and mozzarella on a tomato base.', price: 249 },
 { id: 'veg-burger', name: 'Veg Burger', description: 'Vegetable patty with lettuce and tomato in a toasted bun.', price: 99 },
 { id: 'veg-biryani', name: 'Veg Biryani', description: 'Aromatic basmati rice layered with vegetables and spices.', price: 180 },
];

// Preserve the existing contract. Only quantity comes from the customer.
export function priceDemoItems(items) {
 return items.map(item => {
  const entry = menu.find(candidate => candidate.name === item.name);
  if (!entry || entry.price !== item.price) {
   throw new AppError(422, 'MENU_MISMATCH', 'Use the current menu item name and price');
  }
  return { name: entry.name, quantity: item.quantity, price: entry.price };
 });
}
