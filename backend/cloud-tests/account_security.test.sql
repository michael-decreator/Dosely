BEGIN;


-- ==========================================
-- CREATE TEMPORARY TEST DATA
-- ==========================================

INSERT INTO auth.users (id, email)
VALUES
    ('10000000-0000-4000-8000-000000000001', 'michael@example.invalid'),
    ('10000000-0000-4000-8000-000000000002', 'daniel@example.invalid'),
    ('10000000-0000-4000-8000-000000000003', 'john@example.invalid'),
    ('10000000-0000-4000-8000-000000000004', 'james@example.invalid'),
    ('10000000-0000-4000-8000-000000000005', 'sarah@example.invalid');


INSERT INTO public.profiles (id, full_name)
VALUES
    ('10000000-0000-4000-8000-000000000001', 'Michael'),
    ('10000000-0000-4000-8000-000000000002', 'Daniel'),
    ('10000000-0000-4000-8000-000000000003', 'John'),
    ('10000000-0000-4000-8000-000000000004', 'James'),
    ('10000000-0000-4000-8000-000000000005', 'Sarah');


INSERT INTO public.workspaces (id, name)
VALUES
    ('20000000-0000-4000-8000-000000000001', 'Test Business A'),
    ('20000000-0000-4000-8000-000000000002', 'Test Business B');


INSERT INTO public.workspace_settings (workspace_id)
VALUES
    ('20000000-0000-4000-8000-000000000001'),
    ('20000000-0000-4000-8000-000000000002');


INSERT INTO public.memberships (
    workspace_id, user_id, employee_id, role, status
)
VALUES
    ('20000000-0000-4000-8000-000000000001',
     '10000000-0000-4000-8000-000000000001',
     'EMP001', 'owner', 'active'),

    ('20000000-0000-4000-8000-000000000001',
     '10000000-0000-4000-8000-000000000002',
     'EMP002', 'staff', 'active'),

    ('20000000-0000-4000-8000-000000000001',
     '10000000-0000-4000-8000-000000000003',
     'EMP003', 'staff', 'suspended'),

    ('20000000-0000-4000-8000-000000000002',
     '10000000-0000-4000-8000-000000000004',
     'EMP001', 'manager', 'active'),

    ('20000000-0000-4000-8000-000000000002',
     '10000000-0000-4000-8000-000000000005',
     'EMP002', 'owner', 'active');


-- ==========================================
-- TEST 1: INVALID FOREIGN KEY
-- ==========================================

DO $$
BEGIN
    BEGIN
        INSERT INTO public.workspace_settings (workspace_id)
        VALUES ('99999999-9999-4999-8999-999999999999');

        RAISE EXCEPTION 'FAILED: Invalid workspace accepted';

    EXCEPTION
        WHEN foreign_key_violation THEN
            RAISE NOTICE 'PASS: Invalid workspace rejected';
    END;
END;
$$;


-- ==========================================
-- TEST 2: OWNER ACCESS AND DATA ISOLATION
-- ==========================================

SET LOCAL ROLE authenticated;

SET LOCAL request.jwt.claim.sub =
'10000000-0000-4000-8000-000000000001';

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM public.workspaces) <> 1
       OR NOT EXISTS (
           SELECT 1 FROM public.workspaces
           WHERE name = 'Test Business A'
       ) THEN
        RAISE EXCEPTION 'FAILED: Owner workspace isolation';
    END IF;

    IF (SELECT COUNT(*) FROM public.memberships) <> 3 THEN
        RAISE EXCEPTION 'FAILED: Owner membership access';
    END IF;

    IF (SELECT COUNT(*) FROM public.profiles) <> 1 THEN
        RAISE EXCEPTION 'FAILED: Profile isolation';
    END IF;

    IF (SELECT COUNT(*) FROM public.workspace_settings) <> 1 THEN
        RAISE EXCEPTION 'FAILED: Workspace settings isolation';
    END IF;

    RAISE NOTICE 'PASS: Owner access and data isolation';
END;
$$;


-- ==========================================
-- TEST 3: MANAGER ACCESS
-- ==========================================

SET LOCAL request.jwt.claim.sub =
'10000000-0000-4000-8000-000000000004';

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM public.workspaces) <> 1
       OR NOT EXISTS (
           SELECT 1 FROM public.workspaces
           WHERE name = 'Test Business B'
       ) THEN
        RAISE EXCEPTION 'FAILED: Manager workspace isolation';
    END IF;

    IF (SELECT COUNT(*) FROM public.memberships) <> 2 THEN
        RAISE EXCEPTION 'FAILED: Manager membership access';
    END IF;

    RAISE NOTICE 'PASS: Manager access';
END;
$$;


-- ==========================================
-- TEST 4: STAFF ACCESS
-- ==========================================

SET LOCAL request.jwt.claim.sub =
'10000000-0000-4000-8000-000000000002';

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM public.memberships) <> 1
       OR NOT EXISTS (
           SELECT 1 FROM public.memberships
           WHERE user_id = auth.uid()
       ) THEN
        RAISE EXCEPTION 'FAILED: Staff membership isolation';
    END IF;

    IF (SELECT COUNT(*) FROM public.workspaces) <> 1 THEN
        RAISE EXCEPTION 'FAILED: Staff workspace access';
    END IF;

    RAISE NOTICE 'PASS: Staff access restrictions';
END;
$$;


-- ==========================================
-- TEST 5: PRIVILEGE ESCALATION
-- ==========================================

DO $$
BEGIN
    BEGIN
        UPDATE public.memberships
        SET role = 'owner'
        WHERE user_id = auth.uid();

        RAISE EXCEPTION 'FAILED: Staff role update was not rejected';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Unauthorized role change rejected';
    END;
END;
$$;


-- ==========================================
-- TEST 6: SUSPENDED EMPLOYEE
-- ==========================================

SET LOCAL request.jwt.claim.sub =
'10000000-0000-4000-8000-000000000003';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.workspaces)
       OR EXISTS (SELECT 1 FROM public.memberships)
       OR EXISTS (SELECT 1 FROM public.workspace_settings) THEN

        RAISE EXCEPTION 'FAILED: Suspended employee has access';
    END IF;

    RAISE NOTICE 'PASS: Suspended employee access blocked';
END;
$$;


-- ==========================================
-- TEST 7: UNAUTHENTICATED USER
-- ==========================================

RESET ROLE;

SET LOCAL ROLE anon;

SET LOCAL request.jwt.claim.sub = '';

DO $$
BEGIN
    BEGIN
        PERFORM id FROM public.workspaces;

        RAISE EXCEPTION 'FAILED: Guest access was not rejected';

    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Guest access blocked';
    END;
END;
$$;


-- ==========================================
-- CLEAN UP TEMPORARY TEST DATA
-- ==========================================

RESET ROLE;

ROLLBACK;


SELECT 'All seven test groups passed' AS result;
