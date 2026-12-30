-- Gives one person access to the admin portal.
-- First create their login: Supabase > Authentication > Users > Add user (tick "Auto Confirm User").
-- Then put their email below and run this in the SQL Editor. It should return one row.
insert into public.admins (user_id, email)
select id, email from auth.users where lower(email) = lower('PUT-EMAIL-HERE')
on conflict (user_id) do nothing
returning email as admin_added;

-- To remove someone later:
-- delete from public.admins where lower(email) = lower('their-email');
