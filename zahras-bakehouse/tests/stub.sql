-- Tiruan minimal lingkungan Supabase untuk uji lokal (JANGAN dijalankan di Supabase).
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema realtime;
create table realtime.log(payload jsonb, topic text);
create function realtime.send(payload jsonb, event text, topic text, private boolean) returns void
language sql as 'insert into realtime.log values (payload, topic)';
grant usage on schema public to anon;
