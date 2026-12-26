-- Zahra's Bakehouse — jalankan seluruh file ini di Supabase > SQL Editor.
-- SESUDAHNYA jalankan perintah di bagian paling bawah untuk memasang token backend.

create schema if not exists private;

create table if not exists public.menu_items (
  sku     text primary key,
  name    text not null,
  variant text not null default '',
  price   integer not null check (price > 0),
  active  boolean not null default true
);

create table if not exists public.orders (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  code       text not null unique,
  name       text not null,
  phone      text not null,
  method     text not null check (method in ('pickup','delivery')),
  address    text not null default '',
  note       text not null default '',
  total      integer not null check (total > 0),
  status     text not null default 'pending' check (status in ('pending','paid','expired','failed')),
  qr_string  text,
  qr_url     text,
  expires_at timestamptz not null default now() + interval '15 minutes',
  paid_at    timestamptz,
  created_at timestamptz not null default now()
);

alter table public.orders add column if not exists mode text not null default 'static' check (mode in ('static','dynamic'));
alter table public.orders add column if not exists unique_code integer not null default 0;

create table if not exists public.order_items (
  id       bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  sku      text not null references public.menu_items(sku),
  name     text not null,
  price    integer not null,
  qty      integer not null check (qty between 1 and 50)
);

create table if not exists private.app_config (
  key   text primary key,
  value text not null
);

-- Keamanan: publik hanya boleh MEMBACA menu. Pesanan tidak bisa dibaca/ditulis langsung.
alter table public.menu_items  enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
revoke all on public.menu_items, public.orders, public.order_items from anon, authenticated;
grant select on public.menu_items to anon, authenticated;
drop policy if exists "menu dibaca publik" on public.menu_items;
create policy "menu dibaca publik" on public.menu_items for select to anon, authenticated using (true);

create or replace function private.check_token(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or not exists (
    select 1 from private.app_config
    where key = 'backend_token_sha256'
      and value = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  ) then
    raise exception 'UNAUTHORIZED';
  end if;
end $$;

create or replace function public.zb_order_json(o public.orders) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'code', o.code, 'total', o.total, 'status', o.status,
    'mode', o.mode, 'unique_code', o.unique_code, 'pay_amount', o.total + o.unique_code,
    'qr_string', o.qr_string, 'qr_url', o.qr_url, 'expires_at', o.expires_at,
    'name', o.name, 'phone', o.phone)
$$;
revoke all on function public.zb_order_json(public.orders) from public, anon, authenticated;

-- Membuat pesanan. Harga SELALU diambil dari menu_items, bukan dari browser.
create or replace function public.zb_create_order(p_token text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  c jsonb := p_order->'customer';
  v_items jsonb := p_order->'items';
  v_request uuid := (p_order->>'request_id')::uuid;
  v_name text := btrim(coalesce(c->>'name',''));
  v_phone text := regexp_replace(coalesce(c->>'phone',''), '\D', '', 'g');
  v_method text := c->>'method';
  v_address text := btrim(coalesce(c->>'address',''));
  v_note text := btrim(coalesce(c->>'note',''));
  v_total bigint;
  v_count int;
  v_valid int;
  v_mode text := coalesce(p_order->>'mode', 'static');
  v_code int := 0;
begin
  perform private.check_token(p_token);
  if v_request is null then raise exception 'INVALID_REQUEST'; end if;
  perform pg_advisory_xact_lock(hashtext('zb_create_order'));

  select * into o from public.orders where request_id = v_request;
  if found then return public.zb_order_json(o) || '{"reused":true}'::jsonb; end if;

  if v_phone like '0%' then v_phone := '62' || substr(v_phone, 2); end if;
  if char_length(v_name) not between 2 and 60 then raise exception 'INVALID_NAME'; end if;
  if v_phone !~ '^628[0-9]{7,12}$' then raise exception 'INVALID_PHONE'; end if;
  if v_method is null or v_method not in ('pickup','delivery') then raise exception 'INVALID_METHOD'; end if;
  if v_method = 'delivery' and char_length(v_address) < 8 then raise exception 'INVALID_ADDRESS'; end if;
  if char_length(v_address) > 300 or char_length(v_note) > 200 then raise exception 'TEXT_TOO_LONG'; end if;

  if v_items is null or jsonb_typeof(v_items) <> 'array' then raise exception 'INVALID_ITEMS'; end if;
  v_count := jsonb_array_length(v_items);
  if v_count not between 1 and 100 then raise exception 'INVALID_ITEMS'; end if;
  if (select count(distinct x->>'sku') from jsonb_array_elements(v_items) x) <> v_count then raise exception 'INVALID_ITEMS'; end if;

  select count(*), sum(m.price * (x->>'qty')::int) into v_valid, v_total
  from jsonb_array_elements(v_items) x
  join public.menu_items m on m.sku = x->>'sku' and m.active
  where (x->>'qty') ~ '^[0-9]{1,2}$' and (x->>'qty')::int between 1 and 50;
  if v_valid <> v_count then raise exception 'ITEM_UNAVAILABLE'; end if;
  if v_total > 5000000 then raise exception 'TOTAL_TOO_LARGE'; end if;

  -- Pembatas sederhana terhadap pesanan spam.
  if (select count(*) from public.orders where phone = v_phone and status = 'pending'
        and created_at > now() - interval '15 minutes') >= 3
     or (select count(*) from public.orders where created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'RATE_LIMITED';
  end if;

  if v_mode not in ('static','dynamic') then raise exception 'INVALID_REQUEST'; end if;
  -- Mode statis: nominal transfer (total + kode unik) tidak boleh sama dengan pesanan lain
  -- yang masih menunggu atau dibuat dalam 24 jam terakhir.
  if v_mode = 'static' then
    select g into v_code from generate_series(101, 499) g
    where not exists (select 1 from public.orders x
      where (x.status = 'pending' or x.created_at > now() - interval '1 day')
        and x.total + x.unique_code = v_total + g)
    order by random() limit 1;
    if v_code is null then raise exception 'RATE_LIMITED'; end if;
  end if;

  insert into public.orders (request_id, mode, unique_code, expires_at, code, name, phone, method, address, note, total)
  values (v_request, v_mode, v_code,
    now() + case when v_mode = 'static' then interval '24 hours' else interval '15 minutes' end,
    'ZB-' || to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''), 1, 8)),
    v_name, v_phone, v_method, case when v_method = 'delivery' then v_address else '' end, v_note, v_total)
  returning * into o;

  insert into public.order_items (order_id, sku, name, price, qty)
  select o.id, m.sku, btrim(m.name || ' ' || m.variant), m.price, (x->>'qty')::int
  from jsonb_array_elements(v_items) x
  join public.menu_items m on m.sku = x->>'sku';

  return public.zb_order_json(o) || jsonb_build_object('reused', false, 'items',
    (select jsonb_agg(jsonb_build_object('id', i.sku, 'name', i.name, 'price', i.price, 'quantity', i.qty))
     from public.order_items i where i.order_id = o.id));
end $$;

create or replace function public.zb_set_qr(p_token text, p_id uuid, p_qr text, p_url text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform private.check_token(p_token);
  update public.orders set qr_string = p_qr, qr_url = p_url, expires_at = now() + interval '15 minutes'
  where id = p_id returning * into o;
  return public.zb_order_json(o);
end $$;

create or replace function public.zb_get_order(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform private.check_token(p_token);
  select * into o from public.orders where id = p_id;
  if not found then return null; end if;
  return public.zb_order_json(o);
end $$;

-- 'paid' bersifat final. Pembayaran yang telat masuk tetap boleh mengubah expired/failed menjadi paid.
create or replace function public.zb_set_status(p_token text, p_id uuid, p_status text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  perform private.check_token(p_token);
  update public.orders
     set status = p_status, paid_at = case when p_status = 'paid' then now() else paid_at end
   where id = p_id and status <> p_status
     and (status = 'pending' or (p_status = 'paid' and status in ('expired','failed')));
  select status into v from public.orders where id = p_id;
  return v;
end $$;

create or replace function public.zb_pending_orders(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_token(p_token);
  return coalesce((
    select jsonb_agg(public.zb_order_json(t)) from (
      select * from public.orders
      where status = 'pending' and mode = 'dynamic' and created_at > now() - interval '2 days'
      order by created_at desc limit 30
    ) t), '[]'::jsonb);
end $$;

-- Struk untuk pembeli (tanpa nomor HP dan alamat).
create or replace function public.zb_receipt(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  perform private.check_token(p_token);
  select * into o from public.orders where id = p_id;
  if not found then return null; end if;
  return jsonb_build_object('code', o.code, 'name', o.name, 'method', o.method, 'status', o.status,
    'total', o.total, 'unique_code', o.unique_code, 'pay_amount', o.total + o.unique_code,
    'created_at', o.created_at,
    'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'price', i.price, 'qty', i.qty) order by i.id)
              from public.order_items i where i.order_id = o.id));
end $$;

create or replace function public.zb_admin_orders(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_token(p_token);
  return coalesce((
    select jsonb_agg(public.zb_order_json(t) || jsonb_build_object(
        'method', t.method, 'address', t.address, 'note', t.note, 'created_at', t.created_at,
        'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty) order by i.id)
                  from public.order_items i where i.order_id = t.id))
      order by t.created_at desc)
    from public.orders t
    where t.id in (select id from public.orders where status = 'pending' order by created_at desc limit 100)
  ), '[]'::jsonb);
end $$;

revoke all on function public.zb_receipt(text, uuid), public.zb_admin_orders(text) from public;
grant execute on function public.zb_receipt(text, uuid), public.zb_admin_orders(text) to anon;

revoke all on function private.check_token(text) from public;
revoke all on function public.zb_create_order(text, jsonb), public.zb_set_qr(text, uuid, text, text),
  public.zb_get_order(text, uuid), public.zb_set_status(text, uuid, text), public.zb_pending_orders(text) from public;
grant execute on function public.zb_create_order(text, jsonb), public.zb_set_qr(text, uuid, text, text),
  public.zb_get_order(text, uuid), public.zb_set_status(text, uuid, text), public.zb_pending_orders(text) to anon;

-- Realtime: kirim sinyal ke kanal publik bernama UUID pesanan (tanpa data pribadi).
create or replace function private.broadcast_order_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('status', new.status), 'status', 'order:' || new.id::text, false);
  return new;
end $$;

drop trigger if exists orders_status_broadcast on public.orders;
create trigger orders_status_broadcast after update of status on public.orders
for each row when (old.status is distinct from new.status)
execute function private.broadcast_order_status();

-- Sinyal untuk halaman admin: tanpa data apa pun, hanya "ada perubahan".
create or replace function private.broadcast_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'admin-orders', false);
  return new;
end $$;

drop trigger if exists orders_admin_broadcast on public.orders;
create trigger orders_admin_broadcast after insert or update of status on public.orders
for each row execute function private.broadcast_admin();

insert into public.menu_items (sku, name, variant, price) values
  ('churros-cokelat__reguler', 'Churros Cokelat', '', 20000),
  ('roti-bakar__cokelat', 'Roti Bakar', 'Cokelat', 10000),
  ('roti-bakar__keju', 'Roti Bakar', 'Keju', 10000),
  ('roti-bakar__blueberry', 'Roti Bakar', 'Blueberry', 10000),
  ('roti-bakar__strawberry', 'Roti Bakar', 'Strawberry', 10000),
  ('roti-bakar__susu', 'Roti Bakar', 'Susu', 10000),
  ('garlic-bread__tuna-mayo', 'Garlic Bread', 'Tuna Mayo', 25000),
  ('garlic-bread__tuna-spicy', 'Garlic Bread', 'Tuna Spicy', 25000),
  ('garlic-bread__cheese', 'Garlic Bread', 'Cheese', 20000),
  ('garlic-bread__chicken-cheese', 'Garlic Bread', 'Chicken Cheese', 26000),
  ('gisytoh__mangga', 'Gisytoh', 'Mangga', 25000),
  ('gisytoh__cokelat', 'Gisytoh', 'Cokelat', 25000),
  ('gisytoh__strawberry', 'Gisytoh', 'Strawberry', 25000),
  ('gisytoh__tiramisu', 'Gisytoh', 'Tiramisu', 25000),
  ('roti-maryam__cokelat-keju', 'Roti Maryam', 'Cokelat Keju', 20000),
  ('roti-maryam__susu-keju', 'Roti Maryam', 'Susu Keju', 17000),
  ('banana-nugget__reguler', 'Banana Nugget', '', 10000),
  ('bomb-chicken-burger__mentai', 'Bomb Chicken Burger', 'Mentai', 38000),
  ('bomb-chicken-burger__barbeque', 'Bomb Chicken Burger', 'Barbeque', 45000),
  ('bomb-chicken-burger__onion-cream', 'Bomb Chicken Burger', 'Onion Cream', 38000),
  ('bomb-chicken-burger__original-non-spicy', 'Bomb Chicken Burger', 'Original Non Spicy', 38000),
  ('bomb-chicken-burger__original-spicy', 'Bomb Chicken Burger', 'Original Spicy', 38000),
  ('makaroni-bolognese__reguler', 'Makaroni Bolognese', '', 37000),
  ('makaroni-and-cheese__reguler', 'Makaroni and Cheese', '', 37000),
  ('pizza-panjang-portion__tuna-margaretha', 'Pizza Panjang Portion', 'Tuna Margaretha', 34000),
  ('pizza-panjang-portion__chicken-barbeque', 'Pizza Panjang Portion', 'Chicken Barbeque', 35000),
  ('pizza-panjang-portion__cheese-lovers', 'Pizza Panjang Portion', 'Cheese Lovers', 30000),
  ('pizza-panjang-portion__mite-island', 'Pizza Panjang Portion', 'Mite Island', 35000),
  ('corndog-cheese-sausage__reguler', 'Corndog Cheese Sausage', '', 22000),
  ('es-teler__reguler', 'Es Teler', '', 25000),
  ('es-teler-durian__reguler', 'Es Teler Durian', '', 35000),
  ('juice__jambu', 'Juice', 'Jambu', 14000),
  ('juice__mangga', 'Juice', 'Mangga', 16000),
  ('juice__sirsak', 'Juice', 'Sirsak', 17000),
  ('juice__jeruk-peras', 'Juice', 'Jeruk Peras', 19000),
  ('juice__jeruk-strawberry', 'Juice', 'Jeruk Strawberry', 20000),
  ('juice__alpukat', 'Juice', 'Alpukat', 21000),
  ('juice__strawberry', 'Juice', 'Strawberry', 22000),
  ('smoothies__pisang-naga', 'Smoothies', 'Pisang Naga', 21000),
  ('smoothies__pisang-mangga', 'Smoothies', 'Pisang Mangga', 21000),
  ('smoothies__pisang-kacsu', 'Smoothies', 'Pisang Kacsu', 22000),
  ('smoothies__pisang-ovaltine', 'Smoothies', 'Pisang Ovaltine', 22000),
  ('smoothies__pisang-strawberry', 'Smoothies', 'Pisang Strawberry', 24000),
  ('smoothies__pisang-alpukat', 'Smoothies', 'Pisang Alpukat', 24000),
  ('milkshake__mangga', 'Milkshake', 'Mangga', 24000),
  ('milkshake__cappuccino', 'Milkshake', 'Cappuccino', 25000),
  ('milkshake__cokelat', 'Milkshake', 'Cokelat', 25000),
  ('milkshake__strawberry', 'Milkshake', 'Strawberry', 27000),
  ('milkshake__biscoff', 'Milkshake', 'Biscoff', 32000)
on conflict (sku) do nothing;

-- ===== LANGKAH TERAKHIR =====
-- Ganti GANTI_DENGAN_TOKEN_ACAK (minimal 32 karakter), hapus tanda komentar, lalu jalankan.
-- Token yang SAMA diisikan di Apps Script sebagai BACKEND_TOKEN.
--
-- insert into private.app_config (key, value)
-- values ('backend_token_sha256', encode(sha256(convert_to('GANTI_DENGAN_TOKEN_ACAK', 'UTF8')), 'hex'))
-- on conflict (key) do update set value = excluded.value;
