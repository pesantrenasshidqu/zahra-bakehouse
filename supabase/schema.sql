create extension if not exists pgcrypto with schema extensions;
create table if not exists public.zb_settings(id int primary key default 1 check(id=1), pin_hash text not null);
create table if not exists public.zb_menu(id bigint generated always as identity primary key, name text unique not null, price int not null check(price>=0), active boolean not null default true);
create table if not exists public.zb_orders(
 id bigint generated always as identity primary key, created_at timestamptz not null default now(),
 customer_name text not null, table_number int check(table_number between 1 and 99),
 items jsonb not null, note text, total int not null,
 payment_method text not null check(payment_method in('qris','cashier')),
 payment_status text not null default 'UNPAID' check(payment_status in('UNPAID','PAID')),
 status text not null default 'NEW' check(status in('NEW','PREPARING','READY','COMPLETED')),
 proof text);
alter table public.zb_settings enable row level security;
alter table public.zb_menu enable row level security;
alter table public.zb_orders enable row level security;

-- GANTI PIN di baris bertanda <<< (minimal 8 angka)
do $$ declare pin text := '10301030'; -- <<<
begin
 if pin !~ '^[0-9]{8,}$' then raise exception 'Ganti GANTI_PIN dengan PIN minimal 8 angka'; end if;
 insert into public.zb_settings values(1, extensions.crypt(pin, extensions.gen_salt('bf')))
 on conflict(id) do update set pin_hash=excluded.pin_hash;
end $$;

-- contoh menu, ganti dengan menu asli
insert into public.zb_menu(name,price) values('Brownies',25000),('Roti Sobek',20000),('Es Kopi Susu',18000) on conflict(name) do nothing;

-- hapus versi fungsi lama agar tidak bentrok
do $$ declare f record; begin
 for f in select oid::regprocedure as sig from pg_proc where pronamespace='public'::regnamespace
  and proname in('zb_get_menu','zb_create_order','zb_check_pin','admin_list_orders','admin_update_order_status','admin_mark_paid','admin_get_proof')
 loop execute 'drop function '||f.sig; end loop;
end $$;

create function public.zb_get_menu() returns jsonb language sql security definer set search_path=public as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'price',price) order by id),'[]') from zb_menu where active $$;

create function public.zb_create_order(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare it jsonb; m zb_menu; q int; list jsonb:='[]'; tot int:=0; o zb_orders;
begin
 if coalesce(trim(p->>'name'),'')='' then raise exception 'Nama wajib diisi'; end if;
 if coalesce(jsonb_array_length(p->'items'),0) not between 1 and 30 then raise exception 'Keranjang tidak valid'; end if;
 if length(p->>'proof')>700000 then raise exception 'Bukti terlalu besar'; end if;
 for it in select * from jsonb_array_elements(p->'items') loop
  select * into m from zb_menu where id=(it->>'id')::bigint and active;
  q:=(it->>'qty')::int;
  if m.id is null or q is null or q not between 1 and 50 then raise exception 'Item tidak tersedia'; end if;
  tot:=tot+m.price*q;
  list:=list||jsonb_build_object('name',m.name,'qty',q,'price',m.price,'note',left(it->>'note',100));
 end loop;
 insert into zb_orders(customer_name,table_number,items,note,total,payment_method,proof)
 values(left(trim(p->>'name'),60),(p->>'table')::int,list,left(p->>'note',200),tot,p->>'method',
  case when p->>'method'='qris' then p->>'proof' end) returning * into o;
 return to_jsonb(o)-'proof';
end $$;

create function public.zb_check_pin(p_pin text) returns void language plpgsql security definer set search_path=public,extensions as $$
begin
 if not exists(select 1 from zb_settings where pin_hash=crypt(p_pin,pin_hash)) then raise exception 'PIN salah'; end if;
end $$;

create function public.admin_list_orders(p_pin text) returns jsonb language plpgsql security definer set search_path=public as $$
begin
 perform zb_check_pin(p_pin);
 return (select coalesce(jsonb_agg((to_jsonb(o)-'proof')||jsonb_build_object('has_proof',o.proof is not null) order by o.id),'[]')
  from zb_orders o where o.status<>'COMPLETED' or o.payment_status='UNPAID' or o.created_at>now()-interval '2 days');
end $$;

create function public.admin_update_order_status(p_pin text,p_id bigint,p_status text) returns void language plpgsql security definer set search_path=public as $$
begin
 perform zb_check_pin(p_pin);
 update zb_orders set status=p_status where id=p_id and (status,p_status) in(('NEW','PREPARING'),('PREPARING','READY'),('READY','COMPLETED'));
 if not found then raise exception 'Status sudah berubah, tunggu refresh'; end if;
end $$;

create function public.admin_mark_paid(p_pin text,p_id bigint) returns void language plpgsql security definer set search_path=public as $$
begin
 perform zb_check_pin(p_pin);
 update zb_orders set payment_status='PAID' where id=p_id;
end $$;

create function public.admin_get_proof(p_pin text,p_id bigint) returns text language plpgsql security definer set search_path=public as $$
begin
 perform zb_check_pin(p_pin);
 return (select proof from zb_orders where id=p_id);
end $$;

revoke execute on function public.zb_check_pin(text) from public, anon, authenticated;
grant execute on function public.zb_get_menu(), public.zb_create_order(jsonb), public.admin_list_orders(text),
 public.admin_update_order_status(text,bigint,text), public.admin_mark_paid(text,bigint), public.admin_get_proof(text,bigint) to anon, authenticated;
notify pgrst, 'reload schema';
