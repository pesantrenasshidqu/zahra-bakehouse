// Data menu. Harga di sini hanya untuk TAMPILAN; harga yang ditagih dihitung
// dari tabel menu_items di Supabase. Bila harga berubah, ubah di Supabase
// (dan di sini sebagai cadangan). sku = "<id-menu>__<id-varian>".
(function () {
  const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const raw = [
    ['Churros Cokelat', [['', 20000]]],
    ['Roti Bakar', [['Cokelat', 10000], ['Keju', 10000], ['Blueberry', 10000], ['Strawberry', 10000], ['Susu', 10000]]],
    ['Garlic Bread', [['Tuna Mayo', 25000], ['Tuna Spicy', 25000], ['Cheese', 20000], ['Chicken Cheese', 26000]]],
    ['Gisytoh', [['Mangga', 25000], ['Cokelat', 25000], ['Strawberry', 25000], ['Tiramisu', 25000]]],
    ['Roti Maryam', [['Cokelat Keju', 20000], ['Susu Keju', 17000]]],
    ['Banana Nugget', [['', 10000]]],
    ['Bomb Chicken Burger', [['Mentai', 38000], ['Barbeque', 45000], ['Onion Cream', 38000], ['Original Non Spicy', 38000], ['Original Spicy', 38000]]],
    ['Makaroni Bolognese', [['', 37000]]],
    ['Makaroni and Cheese', [['', 37000]]],
    ['Pizza Panjang Portion', [['Tuna Margaretha', 34000], ['Chicken Barbeque', 35000], ['Cheese Lovers', 30000], ['Mite Island', 35000]]],
    ['Corndog Cheese Sausage', [['', 22000]]],
    // [nama, [[varian, harga, foto]], kategori, foto kartu]
    ['Es Teler', [['', 25000]], 'Es Teler', 'es-teler'],
    ['Es Teler Durian', [['', 35000]], 'Es Teler', 'es-teler-durian'],
    ['Juice', [['Jambu', 14000], ['Mangga', 16000, 'mangga'], ['Sirsak', 17000], ['Jeruk Peras', 19000], ['Jeruk Strawberry', 20000], ['Alpukat', 21000, 'alpukat'], ['Strawberry', 22000, 'strawberry']], 'Juice', 'alpukat'],
    ['Smoothies', [['Pisang Naga', 21000, 'smoothies-pisang-naga'], ['Pisang Mangga', 21000], ['Pisang Kacsu', 22000], ['Pisang Ovaltine', 22000, 'cokelat-ovaltine'], ['Pisang Strawberry', 24000], ['Pisang Alpukat', 24000]], 'Smoothies', 'smoothies-pisang-naga'],
    ['Milkshake', [['Mangga', 24000], ['Cappuccino', 25000, 'milkshake-cappuccino'], ['Cokelat', 25000, 'cokelat-ovaltine'], ['Strawberry', 27000], ['Biscoff', 32000, 'milkshake-biscoff']], 'Milkshake', 'milkshake-biscoff']
  ];
  const path = file => 'img/menu/' + file + '.jpg';
  window.ZB_CATEGORIES = ['Semua', 'Makanan', 'Es Teler', 'Juice', 'Smoothies', 'Milkshake'];
  window.ZB_MENU = raw.map(([name, variants, category, photo]) => ({
    name,
    category: category || 'Makanan',
    image: path(photo || slug(name)),
    variants: variants.map(([variant, price, thumb]) => ({
      sku: slug(name) + '__' + (slug(variant) || 'reguler'), variant, price, active: true,
      thumb: thumb ? path(thumb) : null
    }))
  }));
})();
