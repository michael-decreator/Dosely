BEGIN;


-- Private business registration function

CREATE FUNCTION dosely_private.create_owner_workspace(
    p_workspace_name TEXT,
    p_full_name TEXT
)
RETURNS UUID
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_workspace_id UUID;
    v_email TEXT;
BEGIN

    -- Require authentication
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;


    -- Require a confirmed email address
    SELECT email INTO v_email
    FROM auth.users
    WHERE id = v_user_id
    AND email_confirmed_at IS NOT NULL;

    IF v_email IS NULL THEN
        RAISE EXCEPTION 'Verified email required';
    END IF;


    -- Validate registration information
    IF p_workspace_name IS NULL
       OR CHAR_LENGTH(BTRIM(p_workspace_name)) < 2
       OR CHAR_LENGTH(BTRIM(p_workspace_name)) > 120 THEN

        RAISE EXCEPTION 'Invalid business name';
    END IF;

    IF p_full_name IS NULL
       OR CHAR_LENGTH(BTRIM(p_full_name)) < 2
       OR CHAR_LENGTH(BTRIM(p_full_name)) > 120 THEN

        RAISE EXCEPTION 'Invalid full name';
    END IF;


    -- Prevent simultaneous registrations for the same account
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(v_user_id::TEXT, 0)
    );


    -- Return the existing workspace for an active owner
    SELECT workspace_id INTO v_workspace_id
    FROM public.memberships
    WHERE user_id = v_user_id
    AND role = 'owner'
    AND status = 'active';

    IF v_workspace_id IS NOT NULL THEN
        RETURN v_workspace_id;
    END IF;


    -- Prevent existing employees from registering
    -- another workspace using the same account
    IF EXISTS (
        SELECT 1
        FROM public.memberships
        WHERE user_id = v_user_id
    ) THEN
        RAISE EXCEPTION 'Account already has a membership';
    END IF;


    -- Create the user profile
    INSERT INTO public.profiles (
        id,
        full_name
    )
    VALUES (
        v_user_id,
        BTRIM(p_full_name)
    )
    ON CONFLICT (id) DO NOTHING;


    -- Create the business workspace
    INSERT INTO public.workspaces (
        name,
        email
    )
    VALUES (
        BTRIM(p_workspace_name),
        v_email
    )
    RETURNING id INTO v_workspace_id;


    -- Assign the owner role
    INSERT INTO public.memberships (
        workspace_id,
        user_id,
        employee_id,
        role,
        status
    )
    VALUES (
        v_workspace_id,
        v_user_id,
        'EMP001',
        'owner',
        'active'
    );


    -- Create default business settings
    INSERT INTO public.workspace_settings (
        workspace_id
    )
    VALUES (
        v_workspace_id
    );


    RETURN v_workspace_id;

END;
$$;


-- Secure the private function

REVOKE ALL ON FUNCTION
dosely_private.create_owner_workspace(TEXT, TEXT)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
dosely_private.create_owner_workspace(TEXT, TEXT)
TO authenticated;


-- Public API wrapper

CREATE FUNCTION public.create_owner_workspace(
    p_workspace_name TEXT,
    p_full_name TEXT
)
RETURNS UUID
LANGUAGE SQL
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT dosely_private.create_owner_workspace(
        p_workspace_name,
        p_full_name
    );
$$;


REVOKE ALL ON FUNCTION
public.create_owner_workspace(TEXT, TEXT)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.create_owner_workspace(TEXT, TEXT)
TO authenticated;


COMMIT;