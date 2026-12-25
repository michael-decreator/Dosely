BEGIN;

-- Invitations and audit entries stay in the private schema, not the Data API.
CREATE TABLE IF NOT EXISTS dosely_private.employee_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id),
    employee_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('manager', 'staff')),
    token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','cancelled')),
    invited_by UUID NOT NULL REFERENCES public.profiles(id),
    accepted_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    resolved_at TIMESTAMPTZ,
    UNIQUE (workspace_id, employee_id)
);

CREATE TABLE IF NOT EXISTS dosely_private.employee_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id),
    actor_user_id UUID NOT NULL REFERENCES public.profiles(id),
    actor_name TEXT NOT NULL,
    actor_employee_id TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id UUID NOT NULL,
    target_employee_id TEXT NOT NULL,
    target_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    before_value JSONB,
    after_value JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS employee_audit_workspace_time
ON dosely_private.employee_audit(workspace_id, created_at DESC);

ALTER TABLE dosely_private.employee_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE dosely_private.employee_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dosely_private.employee_invitations, dosely_private.employee_audit
FROM PUBLIC, anon, authenticated;

-- This helper is callable solely by the privileged employee functions.
CREATE OR REPLACE FUNCTION dosely_private.log_employee_change(
    p_workspace UUID, p_action TEXT, p_target UUID, p_employee_id TEXT,
    p_target_name TEXT, p_reason TEXT, p_before JSONB, p_after JSONB
) RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    v_actor RECORD;
BEGIN
    SELECT m.user_id, m.employee_id, m.role, p.full_name
      INTO STRICT v_actor
      FROM public.memberships m JOIN public.profiles p ON p.id = m.user_id
     WHERE m.workspace_id = p_workspace AND m.user_id = auth.uid() AND m.status = 'active';
    INSERT INTO dosely_private.employee_audit(
        workspace_id, actor_user_id, actor_name, actor_employee_id, actor_role,
        action, target_id, target_employee_id, target_name, reason, before_value, after_value
    ) VALUES (
        p_workspace, v_actor.user_id, v_actor.full_name, v_actor.employee_id, v_actor.role,
        p_action, p_target, p_employee_id, p_target_name, p_reason, p_before, p_after
    );
END;
$$;

-- An owner-only snapshot never includes token hashes, passwords or auth sessions.
-- The parent RPC has already checked the caller's role and workspace.
CREATE OR REPLACE FUNCTION dosely_private.employee_snapshot(p_workspace UUID)
RETURNS JSONB LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'workspaceId', p_workspace,
        'generatedAt', clock_timestamp(),
        'version', (extract(epoch FROM clock_timestamp()) * 1000000)::BIGINT,
        'employees', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', m.id, 'userId', m.user_id, 'employeeId', m.employee_id,
                'fullName', p.full_name, 'email', u.email, 'role', m.role,
                'status', m.status, 'createdAt', m.created_at, 'updatedAt', m.updated_at
            ) ORDER BY m.employee_id)
            FROM public.memberships m JOIN public.profiles p ON p.id = m.user_id
            JOIN auth.users u ON u.id = m.user_id WHERE m.workspace_id = p_workspace
        ), '[]'::jsonb),
        'invitations', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', i.id, 'employeeId', i.employee_id, 'fullName', i.full_name,
                'email', i.email, 'role', i.role,
                'status', CASE WHEN i.state='pending' AND i.expires_at <= now() THEN 'expired' ELSE i.state END,
                'createdAt', i.created_at, 'expiresAt', i.expires_at
            ) ORDER BY i.created_at DESC)
            FROM dosely_private.employee_invitations i WHERE i.workspace_id = p_workspace
              AND i.state <> 'accepted'
        ), '[]'::jsonb),
        'activity', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', a.id, 'actorName', a.actor_name, 'actorEmployeeId', a.actor_employee_id,
                'actorRole', a.actor_role, 'action', a.action, 'targetEmployeeId', a.target_employee_id,
                'targetName', a.target_name, 'reason', a.reason, 'before', a.before_value,
                'after', a.after_value, 'createdAt', a.created_at
            ) ORDER BY a.created_at DESC)
            FROM (SELECT * FROM dosely_private.employee_audit WHERE workspace_id = p_workspace
                  ORDER BY created_at DESC LIMIT 100) a
        ), '[]'::jsonb)
    );
$$;

-- All owner operations are checked again in PostgreSQL, not just in Express.
CREATE OR REPLACE FUNCTION dosely_private.manage_employees(
    p_workspace UUID, p_action TEXT, p_payload JSONB
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    v_name TEXT;
    v_email TEXT;
    v_role TEXT;
    v_status TEXT;
    v_hash TEXT;
    v_reason TEXT;
    v_employee_id TEXT;
    v_next INTEGER;
    v_target UUID;
    v_invite dosely_private.employee_invitations%ROWTYPE;
    v_member public.memberships%ROWTYPE;
    v_old_name TEXT;
    v_before JSONB;
    v_after JSONB;
    v_invitation_id UUID;
BEGIN
    IF p_workspace IS NULL OR auth.uid() IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied';
    END IF;

    -- Serialize owner changes and enrollment for this workspace.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace::text, 1));
    IF NOT dosely_private.has_workspace_role(p_workspace, ARRAY['owner']::text[]) THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied';
    END IF;

    IF p_action NOT IN ('list','invite','update','cancel') OR p_action IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid action';
    END IF;

    IF p_action <> 'list' THEN
        v_reason := btrim(COALESCE(p_payload->>'reason',''));
        IF char_length(v_reason) NOT BETWEEN 3 AND 500 THEN
            RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Enter a reason between 3 and 500 characters';
        END IF;
    END IF;

    IF p_action = 'invite' THEN
        v_name := btrim(COALESCE(p_payload->>'fullName',''));
        v_email := lower(btrim(COALESCE(p_payload->>'email','')));
        v_role := p_payload->>'role';
        v_hash := p_payload->>'tokenHash';
        IF char_length(v_name) NOT BETWEEN 2 AND 120 OR char_length(v_email) > 254
           OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
           OR v_role IS NULL OR v_role NOT IN ('manager','staff')
           OR v_hash IS NULL OR v_hash !~ '^[a-f0-9]{64}$' THEN
            RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid invitation details';
        END IF;

        IF EXISTS (
            SELECT 1 FROM public.memberships m JOIN auth.users u ON u.id = m.user_id
            WHERE m.workspace_id = p_workspace AND lower(u.email) = v_email
        ) THEN
            RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='This email already has a membership in this workspace';
        END IF;

        IF EXISTS (SELECT 1 FROM dosely_private.employee_invitations
                   WHERE workspace_id = p_workspace AND email = v_email
                     AND state='pending' AND expires_at > now()) THEN
            RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='An active invitation already exists for this email';
        END IF;

        SELECT COALESCE(MAX(n),0)+1 INTO v_next FROM (
            SELECT substring(employee_id FROM '^EMP([0-9]{1,8})$')::INTEGER AS n
              FROM public.memberships WHERE workspace_id=p_workspace
            UNION ALL
            SELECT substring(employee_id FROM '^EMP([0-9]{1,8})$')::INTEGER AS n
              FROM dosely_private.employee_invitations WHERE workspace_id=p_workspace
        ) ids;
        IF v_next > 99999999 THEN
            RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Employee ID limit reached';
        END IF;
        v_employee_id := 'EMP' || lpad(v_next::text, greatest(3,length(v_next::text)), '0');

        INSERT INTO dosely_private.employee_invitations(
            workspace_id, employee_id, full_name, email, role, token_hash, invited_by, expires_at
        ) VALUES (
            p_workspace, v_employee_id, v_name, v_email, v_role, v_hash, auth.uid(), now()+interval '7 days'
        ) RETURNING * INTO v_invite;
        v_invitation_id := v_invite.id;
        PERFORM dosely_private.log_employee_change(
            p_workspace,'employee_invited',v_invite.id,v_employee_id,v_name,v_reason,NULL,
            jsonb_build_object('fullName',v_name,'email',v_email,'role',v_role,'status','pending')
        );

    ELSIF p_action = 'update' THEN
        v_target := (p_payload->>'targetId')::UUID;
        v_name := btrim(COALESCE(p_payload->>'fullName',''));
        v_role := p_payload->>'role';
        v_status := p_payload->>'status';
        IF char_length(v_name) NOT BETWEEN 2 AND 120
           OR v_role IS NULL OR v_role NOT IN ('manager','staff')
           OR v_status IS NULL OR v_status NOT IN ('active','suspended') THEN
            RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid employee details';
        END IF;

        SELECT * INTO v_member FROM public.memberships
        WHERE id=v_target AND workspace_id=p_workspace AND role IN ('manager','staff')
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Employee cannot be changed';
        END IF;
        IF v_member.status NOT IN ('active','suspended') THEN
            RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='This membership cannot be changed from its current status';
        END IF;
        SELECT full_name INTO STRICT v_old_name FROM public.profiles WHERE id=v_member.user_id;
        v_before := jsonb_build_object('fullName',v_old_name,'role',v_member.role,'status',v_member.status);
        v_after := jsonb_build_object('fullName',v_name,'role',v_role,'status',v_status);
        IF v_before = v_after THEN
            RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='No employee changes were made';
        END IF;

        UPDATE public.profiles SET full_name=v_name, updated_at=now() WHERE id=v_member.user_id;
        UPDATE public.memberships SET role=v_role,status=v_status,updated_at=now() WHERE id=v_member.id;
        PERFORM dosely_private.log_employee_change(
            p_workspace,'employee_updated',v_member.id,v_member.employee_id,v_name,v_reason,v_before,v_after
        );

    ELSIF p_action = 'cancel' THEN
        v_target := (p_payload->>'targetId')::UUID;
        SELECT * INTO v_invite FROM dosely_private.employee_invitations
        WHERE id=v_target AND workspace_id=p_workspace AND state='pending' FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Invitation cannot be cancelled';
        END IF;
        UPDATE dosely_private.employee_invitations
           SET state='cancelled', resolved_at=now() WHERE id=v_invite.id;
        PERFORM dosely_private.log_employee_change(
            p_workspace,'invitation_cancelled',v_invite.id,v_invite.employee_id,
            v_invite.full_name,v_reason,
            jsonb_build_object('status',CASE WHEN v_invite.expires_at <= now() THEN 'expired' ELSE 'pending' END),
            jsonb_build_object('status','cancelled')
        );
    END IF;

    RETURN jsonb_build_object('snapshot',dosely_private.employee_snapshot(p_workspace),
                             'invitationId',v_invitation_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.manage_employees(p_workspace UUID,p_action TEXT,p_payload JSONB)
RETURNS JSONB LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT dosely_private.manage_employees(p_workspace,p_action,p_payload); $$;

-- Anonymous signup can check a high-entropy code against an email, without retrieving
-- any business information. Actual membership creation still requires verified auth.
CREATE OR REPLACE FUNCTION public.employee_invite_valid(p_email TEXT,p_token_hash TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT EXISTS(
        SELECT 1 FROM dosely_private.employee_invitations
        WHERE token_hash=p_token_hash AND email=lower(btrim(p_email))
          AND state='pending' AND expires_at > now()
    );
$$;

CREATE OR REPLACE FUNCTION dosely_private.accept_employee_invite(p_token_hash TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_email TEXT;
    v_workspace UUID;
    v_invite dosely_private.employee_invitations%ROWTYPE;
    v_member public.memberships%ROWTYPE;
BEGIN
    SELECT lower(email) INTO v_email FROM auth.users
      WHERE id=v_uid AND email_confirmed_at IS NOT NULL;
    IF v_uid IS NULL OR v_email IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Verified email required';
    END IF;

    -- Same per-user lock as existing owner registration, then the workspace lock.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_uid::text,0));
    SELECT workspace_id INTO v_workspace FROM dosely_private.employee_invitations
      WHERE token_hash=p_token_hash AND email=v_email;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Invitation is invalid, expired or already used';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text,1));
    SELECT * INTO v_invite FROM dosely_private.employee_invitations
      WHERE token_hash=p_token_hash AND email=v_email FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Invitation is invalid, expired or already used';
    END IF;

    -- Safely retry activation if a successful answer was lost.
    IF v_invite.state='accepted' AND v_invite.accepted_by=v_uid THEN
        SELECT * INTO v_member FROM public.memberships
          WHERE workspace_id=v_invite.workspace_id AND user_id=v_uid AND status='active';
        IF FOUND THEN
            RETURN jsonb_build_object('workspaceId',v_member.workspace_id,'employeeId',v_member.employee_id);
        END IF;
    END IF;
    IF v_invite.state <> 'pending' OR v_invite.expires_at <= now() THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Invitation is invalid, expired or already used';
    END IF;
    IF EXISTS(SELECT 1 FROM public.memberships WHERE user_id=v_uid) THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Account already has a business membership';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.memberships WHERE workspace_id=v_workspace AND role='owner' AND status='active') THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='Workspace is unavailable';
    END IF;

    INSERT INTO public.profiles(id,full_name) VALUES(v_uid,v_invite.full_name)
      ON CONFLICT (id) DO UPDATE SET full_name=EXCLUDED.full_name,updated_at=now();
    INSERT INTO public.memberships(workspace_id,user_id,employee_id,role,status)
      VALUES(v_workspace,v_uid,v_invite.employee_id,v_invite.role,'active')
      RETURNING * INTO v_member;
    UPDATE dosely_private.employee_invitations SET state='accepted',accepted_by=v_uid,resolved_at=now()
      WHERE id=v_invite.id;
    PERFORM dosely_private.log_employee_change(
        v_workspace,'invitation_accepted',v_member.id,v_member.employee_id,v_invite.full_name,
        'Employee verified email and accepted invitation',NULL,
        jsonb_build_object('role',v_member.role,'status','active')
    );
    RETURN jsonb_build_object('workspaceId',v_workspace,'employeeId',v_member.employee_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_employee_invite(p_token_hash TEXT)
RETURNS JSONB LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT dosely_private.accept_employee_invite(p_token_hash); $$;

REVOKE ALL ON FUNCTION dosely_private.log_employee_change(UUID,TEXT,UUID,TEXT,TEXT,TEXT,JSONB,JSONB)
FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION dosely_private.employee_snapshot(UUID) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION dosely_private.manage_employees(UUID,TEXT,JSONB) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.manage_employees(UUID,TEXT,JSONB) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION dosely_private.accept_employee_invite(TEXT) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.accept_employee_invite(TEXT) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.employee_invite_valid(TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION dosely_private.manage_employees(UUID,TEXT,JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manage_employees(UUID,TEXT,JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION dosely_private.accept_employee_invite(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_employee_invite(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.employee_invite_valid(TEXT,TEXT) TO anon,authenticated;

COMMIT;
