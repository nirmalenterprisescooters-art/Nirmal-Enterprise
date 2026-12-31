-- Nirmal Enterprises: database for the live admin portal.
-- Supabase > SQL Editor > New query > paste this whole file > Run. Safe to run again.

-- ---------- Who is an admin ----------
create table if not exists public.admins (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  email    text not null,
  added_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()))
$$;

-- ---------- Vehicles ----------
create table if not exists public.products (
  id                text primary key check (id ~ '^[a-z0-9-]{1,60}$'),
  sort_order        integer not null default 100,
  published         boolean not null default true,
  brand             text not null check (length(brand) between 1 and 80),
  name              text not null check (length(name) between 1 and 80),
  variant           text not null default '',
  category          text not null default 'scooter' check (category in ('scooter', 'bike')),
  price             integer not null check (price > 0),
  range_km          text not null default '',
  top_speed_kmh     numeric not null default 0,
  charging_time_hrs numeric,
  battery_kwh       numeric not null default 0,
  badge             text not null default '',
  images            text[] not null default '{}',
  colors            text[] not null default '{}',
  highlights        text[] not null default '{}',
  accent            text not null default '#10b981' check (accent ~ '^#[0-9a-fA-F]{6}$'),
  body_tint         text not null default '#e2e8f0' check (body_tint ~ '^#[0-9a-fA-F]{6}$'),
  emi_enabled       boolean not null default true
);

-- ---------- Contact details (always exactly one row) ----------
create table if not exists public.site_settings (
  id                    integer primary key default 1 check (id = 1),
  phone                 text not null check (phone ~ '^[6-9][0-9]{9}$'),
  whatsapp              text not null check (whatsapp ~ '^[6-9][0-9]{9}$'),
  email                 text not null,
  address               text not null,
  city_state            text not null,
  working_hours         text not null,
  maps_link             text not null check (maps_link ~ '^https://'),
  map_embed_url         text not null check (map_embed_url ~ '^https://(www|maps)\.google\.com/'),
  spotlight_badge       text not null default 'Showroom Spotlight',
  spotlight_tag         text not null default '100% Electric',
  spotlight_image       text not null default '' check (spotlight_image = '' or spotlight_image ~ '^https://'),
  spotlight_stat1_label text not null default 'Range',
  spotlight_stat1_value text not null default 'Up to 195 km',
  spotlight_stat2_label text not null default 'Top Speed',
  spotlight_stat2_value text not null default '120 km/h',
  spotlight_stat3_label text not null default 'EMI Starts',
  spotlight_stat3_value text not null default '₹2,499/mo'
);

-- Upgrade existing databases without losing data
alter table public.site_settings
  add column if not exists spotlight_badge       text not null default 'Showroom Spotlight',
  add column if not exists spotlight_tag         text not null default '100% Electric',
  add column if not exists spotlight_image       text not null default '' check (spotlight_image = '' or spotlight_image ~ '^https://'),
  add column if not exists spotlight_stat1_label text not null default 'Range',
  add column if not exists spotlight_stat1_value text not null default 'Up to 195 km',
  add column if not exists spotlight_stat2_label text not null default 'Top Speed',
  add column if not exists spotlight_stat2_value text not null default '120 km/h',
  add column if not exists spotlight_stat3_label text not null default 'EMI Starts',
  add column if not exists spotlight_stat3_value text not null default '₹2,499/mo';

-- ---------- Customer enquiries ----------
create table if not exists public.leads (
  id             bigint generated always as identity primary key,
  created_at     timestamptz not null default now(),
  enquiry_id     text not null default '' check (length(enquiry_id) <= 40),
  full_name      text not null check (length(full_name) between 2 and 120),
  phone          text not null check (phone ~ '^[6-9][0-9]{9}$'),
  email          text not null default '' check (length(email) <= 200),
  model          text not null default '' check (length(model) <= 200),
  enquiry_type   text not null default '' check (length(enquiry_type) <= 60),
  preferred_date text not null default '' check (length(preferred_date) <= 20),
  message        text not null default '' check (length(message) <= 2000),
  status         text not null default 'new' check (status in ('new', 'contacted', 'test_ride', 'sold', 'closed')),
  notes          text not null default '' check (length(notes) <= 4000)
);
create index if not exists leads_created_at_idx on public.leads (created_at desc);

-- ---------- Activity history (written only by the database itself) ----------
create table if not exists public.activity_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      text not null,
  action     text not null,
  area       text not null,
  item       text not null default '',
  changes    jsonb
);
create index if not exists activity_log_at_idx on public.activity_log (at desc);

create or replace function public.log_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  after_row  jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_data   jsonb := coalesce(after_row, before_row);
  diff       jsonb;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_object('from', before_row -> k, 'to', after_row -> k))
      into diff
      from jsonb_object_keys(after_row) as k
     where before_row -> k is distinct from after_row -> k;
    if diff is null then return null; end if;
  end if;

  insert into public.activity_log (actor, action, area, item, changes)
  values (
    coalesce((select auth.jwt()) ->> 'email', 'Supabase dashboard'),
    case tg_op when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'deleted' end,
    case tg_table_name when 'products' then 'Vehicle' when 'leads' then 'Enquiry'
                       when 'site_settings' then 'Contact details' else 'Admin user' end,
    case tg_table_name when 'products' then row_data ->> 'name'
                       when 'leads' then row_data ->> 'full_name'
                       when 'admins' then row_data ->> 'email' else '' end,
    diff
  );
  return null;
end $$;

create or replace function public.log_event(kind text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not an admin'; end if;
  if kind is null or kind not in ('signed in', 'signed out', 'exported enquiries', 'changed password') then
    raise exception 'Unknown event';
  end if;
  insert into public.activity_log (actor, action, area)
  values (coalesce((select auth.jwt()) ->> 'email', 'unknown'), kind, 'Account');
end $$;

-- ---------- Starting data: exactly what the website shows today ----------
insert into public.site_settings (phone, whatsapp, email, address, city_state, working_hours, maps_link, map_embed_url)
values ('9876543210', '9876543210', 'sales@nirmalevmotors.example',
  'Shop 12–14, Green Arcade, Main Station Road, Pune, Maharashtra 411001', 'Pune, Maharashtra',
  'Mon – Sun: 9:30 AM – 8:00 PM',
  'https://www.google.com/maps/search/?api=1&query=Pune,Maharashtra',
  'https://www.google.com/maps?q=Pune,Maharashtra&output=embed')
on conflict (id) do nothing;

insert into public.products (id, sort_order, brand, name, variant, category, price, range_km, top_speed_kmh, charging_time_hrs, battery_kwh, badge, accent, body_tint, colors, highlights)
select * from (values
  ('ola-s1-pro', 10, 'Ola Electric', 'Ola S1 Pro', 'Gen 2 • 4 kWh', 'scooter', 129999, '195', 120, 6.5, 4.0, 'Best Seller', '#10b981', '#e2e8f0',
    array['Matte White','Midnight Blue','Stellar Emerald','Jet Black'],
    array['195 km IDC range for city & highway commutes','11 kW peak motor with Hyper Mode acceleration','7-inch touchscreen with MoveOS & navigation','34L under-seat boot storage & cruise control']),
  ('ather-450x', 20, 'Ather Energy', 'Ather 450X', '3.7 kWh • Pro Pack', 'scooter', 154999, '150', 90, 5.4, 3.7, 'Performance Pick', '#14b8a6', '#cbd5e1',
    array['Lunar Grey','Space Grey','Cosmic Black','True Red'],
    array['Aluminum chassis for razor-sharp handling','Warp Mode + Magic Twist regenerative braking','Google Maps powered 7-inch TFT dashboard','Fast charging via Ather Grid network']),
  ('tvs-iqube-s', 30, 'TVS Motor', 'TVS iQube S', '3.4 kWh • Family EV', 'scooter', 119999, '100', 78, 4.5, 3.4, 'Family Favorite', '#059669', '#f1f5f9',
    array['Copper Bronze','Mercury Grey','Mint Blue','Lucid Yellow'],
    array['Plush long seat & upright family-friendly comfort','IP67 water & dust resistant battery pack','32L spacious boot fits 2 half-face helmets','SmartXonnect app with geo-fencing & alerts']),
  ('bajaj-chetak-3201', 40, 'Bajaj Auto', 'Bajaj Chetak', 'Premium • Metal Body', 'scooter', 127499, '136', 73, 5.0, 3.2, 'Classic Metal', '#0ea5e9', '#dbeafe',
    array['Indigo Metallic','Hazelnut','Brooklyn Black','Matte Coarse Grey'],
    array['Solid full-metal body with timeless iconic design','On-board charger — plug into any 5A socket','Reverse mode & hill-hold assist included','Smooth, silent city ride with low upkeep']),
  ('revolt-rv400', 50, 'Revolt Motors', 'Revolt RV400', 'BRZ / Standard • 3.24 kWh', 'bike', 139950, '150', 85, 4.5, 3.24, 'Swappable Battery', '#22c55e', '#1e293b',
    array['Rebel Red','Cosmic Black','Mist Grey','India Blue'],
    array['Removable battery — charge indoors easily','3 riding modes: Eco, Normal & Sport','Full LED headlamp & sporty motorcycle stance','App-connected anti-theft & ride telemetry']),
  ('ultraviolette-f77', 60, 'Ultraviolette', 'Ultraviolette F77', 'Mach 2 • 7.1 kWh', 'bike', 299000, '211', 155, 4.0, 7.1, 'Flagship E-Bike', '#10b981', '#0f172a',
    array['Plasma Red','Stealth Grey','Lightning White','Afterburner Yellow'],
    array['211 km IDC range & thrilling 155 km/h top speed','Dual-channel ABS & multi-level traction control','Aviation-inspired sculpted aerodynamic design','Up to 8 years / 8,00,000 km battery warranty plan'])
) as seed
where not exists (select 1 from public.products);

-- ---------- Record every change ----------
drop trigger if exists log_products on public.products;
create trigger log_products after insert or update or delete on public.products
  for each row execute function public.log_change();
drop trigger if exists log_settings on public.site_settings;
create trigger log_settings after update on public.site_settings
  for each row execute function public.log_change();
drop trigger if exists log_leads on public.leads;
create trigger log_leads after update or delete on public.leads
  for each row execute function public.log_change();
drop trigger if exists log_admins on public.admins;
create trigger log_admins after insert or delete on public.admins
  for each row execute function public.log_change();

-- ---------- Permissions: start from nothing, then allow only what is needed ----------
alter table public.admins        enable row level security;
alter table public.products      enable row level security;
alter table public.site_settings enable row level security;
alter table public.leads         enable row level security;
alter table public.activity_log  enable row level security;

revoke all on public.admins, public.products, public.site_settings, public.leads, public.activity_log
  from public, anon, authenticated;
revoke all on function public.is_admin(), public.log_change(), public.log_event(text)
  from public, anon, authenticated;

grant usage on schema public to anon, authenticated;
grant execute on function public.is_admin(), public.log_event(text) to authenticated;
grant select on public.products, public.site_settings to anon, authenticated;
grant insert, update, delete on public.products to authenticated;
grant update on public.site_settings to authenticated;
-- Visitors can send an enquiry but can never read one, or set its status or notes
grant insert (enquiry_id, full_name, phone, email, model, enquiry_type, preferred_date, message)
  on public.leads to anon, authenticated;
grant select, delete on public.leads to authenticated;
grant update (status, notes) on public.leads to authenticated;
-- Nobody, admins included, can edit or delete the history from the portal
grant select on public.activity_log to authenticated;

drop policy if exists "visitors see published vehicles" on public.products;
create policy "visitors see published vehicles" on public.products
  for select to anon, authenticated using (published);
drop policy if exists "admins manage vehicles" on public.products;
create policy "admins manage vehicles" on public.products
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "anyone reads contact details" on public.site_settings;
create policy "anyone reads contact details" on public.site_settings
  for select to anon, authenticated using (true);
drop policy if exists "admins edit contact details" on public.site_settings;
create policy "admins edit contact details" on public.site_settings
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "anyone sends an enquiry" on public.leads;
create policy "anyone sends an enquiry" on public.leads
  for insert to anon, authenticated with check (true);
drop policy if exists "admins read enquiries" on public.leads;
create policy "admins read enquiries" on public.leads
  for select to authenticated using ((select public.is_admin()));
drop policy if exists "admins update enquiries" on public.leads;
create policy "admins update enquiries" on public.leads
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "admins delete enquiries" on public.leads;
create policy "admins delete enquiries" on public.leads
  for delete to authenticated using ((select public.is_admin()));

drop policy if exists "admins read history" on public.activity_log;
create policy "admins read history" on public.activity_log
  for select to authenticated using ((select public.is_admin()));

-- ---------- Vehicle photos: public to view, only admins can upload ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vehicle-photos', 'vehicle-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "admins upload vehicle photos" on storage.objects;
create policy "admins upload vehicle photos" on storage.objects
  for insert to authenticated with check (bucket_id = 'vehicle-photos' and (select public.is_admin()));
