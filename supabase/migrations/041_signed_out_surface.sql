-- Only the sign-in lookup stays callable without signing in.
-- PostgreSQL lets everyone execute a new function unless that is revoked, so is_admin() and
-- admin_delete_user() could still be called by a visitor who is not signed in. Both already refuse
-- such a visitor (is_admin() answers false, admin_delete_user() raises), so no behaviour changes:
-- this takes the two off the public surface. Signed-in accounts keep both — the row policies call
-- is_admin(), and the Admin page calls admin_delete_user(). resolve_login() stays public because
-- the sign-in form needs it before there is a session; it returns only the internal login address
-- built from the username.
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;
grant execute on function public.admin_delete_user(uuid) to authenticated, service_role;
