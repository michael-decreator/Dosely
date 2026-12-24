BEGIN;


-- 1. Create a private schema for security functions

CREATE SCHEMA IF NOT EXISTS dosely_private;

REVOKE ALL ON SCHEMA dosely_private
FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA dosely_private
TO authenticated;


-- 2. Function for checking workspace roles

CREATE FUNCTION dosely_private.has_workspace_role(
    target_workspace_id UUID,
    allowed_roles TEXT[]
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.memberships AS m
        WHERE m.workspace_id = target_workspace_id
        AND m.user_id = (SELECT auth.uid())
        AND m.status = 'active'
        AND m.role = ANY(allowed_roles)
    );
$$;


-- Restrict access to the security function

REVOKE ALL ON FUNCTION
dosely_private.has_workspace_role(UUID, TEXT[])
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
dosely_private.has_workspace_role(UUID, TEXT[])
TO authenticated;


-- 3. Allow users to view their own profile

CREATE POLICY "Users can view their own profile"
ON public.profiles
FOR SELECT
TO authenticated
USING (
    id = (SELECT auth.uid())
);


-- 4. Allow active members to view their workspace

CREATE POLICY "Active members can view their workspace"
ON public.workspaces
FOR SELECT
TO authenticated
USING (
    dosely_private.has_workspace_role(
        id,
        ARRAY['owner', 'manager', 'staff']::TEXT[]
    )
);


-- 5. Allow active users to view their own membership

CREATE POLICY "Users can view their own active membership"
ON public.memberships
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    AND status = 'active'
);


-- 6. Allow owners and managers to view workspace memberships

CREATE POLICY "Leadership can view workspace memberships"
ON public.memberships
FOR SELECT
TO authenticated
USING (
    dosely_private.has_workspace_role(
        workspace_id,
        ARRAY['owner', 'manager']::TEXT[]
    )
);


-- 7. Allow active members to view workspace settings

CREATE POLICY "Active members can view workspace settings"
ON public.workspace_settings
FOR SELECT
TO authenticated
USING (
    dosely_private.has_workspace_role(
        workspace_id,
        ARRAY['owner', 'manager', 'staff']::TEXT[]
    )
);


-- 8. Reset client table permissions

REVOKE ALL PRIVILEGES
ON TABLE
    public.workspaces,
    public.profiles,
    public.memberships,
    public.workspace_settings
FROM PUBLIC, anon, authenticated;


-- 9. Grant signed-in users read-only access
-- RLS determines which rows each user can actually see

GRANT SELECT
ON TABLE
    public.workspaces,
    public.profiles,
    public.memberships,
    public.workspace_settings
TO authenticated;


COMMIT;