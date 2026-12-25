-- Optional branding lookup. Same high-entropy invitation/email proof as employee_invite_valid.
-- No access to membership or employee records is granted. Existing role checks are unchanged.
BEGIN;
CREATE OR REPLACE FUNCTION public.employee_invite_brand(p_email TEXT,p_token_hash TEXT)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT w.name FROM dosely_private.employee_invitations i
 JOIN public.workspaces w ON w.id=i.workspace_id
 WHERE i.token_hash=p_token_hash AND i.email=lower(btrim(p_email))
 AND i.state='pending' AND i.expires_at>now()
 LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.employee_invite_brand(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.employee_invite_brand(TEXT,TEXT) TO anon,authenticated;
COMMIT;
