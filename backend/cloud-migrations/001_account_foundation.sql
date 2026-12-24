BEGIN;

-- 1. Workspaces
CREATE TABLE public.workspaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 2. User profiles
CREATE TABLE public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id),
    full_name TEXT NOT NULL,
    phone TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 3. Workspace memberships
CREATE TABLE public.memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    workspace_id UUID NOT NULL
        REFERENCES public.workspaces(id),

    user_id UUID NOT NULL
        REFERENCES public.profiles(id),

    employee_id TEXT NOT NULL,

    role TEXT NOT NULL
        CHECK (role IN ('owner', 'manager', 'staff')),

    status TEXT NOT NULL DEFAULT 'active'
        CHECK (
            status IN (
                'pending',
                'active',
                'suspended',
                'deactivated'
            )
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (workspace_id, user_id),
    UNIQUE (workspace_id, employee_id)
);


-- Prevent a user from having multiple active workspaces
CREATE UNIQUE INDEX one_active_workspace_per_user
ON public.memberships(user_id)
WHERE status = 'active';


-- 4. Workspace settings
CREATE TABLE public.workspace_settings (
    workspace_id UUID PRIMARY KEY
        REFERENCES public.workspaces(id),

    currency TEXT NOT NULL DEFAULT 'GHS',

    timezone TEXT NOT NULL DEFAULT 'Africa/Accra',

    expiry_warning_days INTEGER NOT NULL DEFAULT 30
        CHECK (expiry_warning_days > 0),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 5. Enable Row Level Security
ALTER TABLE public.workspaces
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.profiles
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.memberships
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_settings
ENABLE ROW LEVEL SECURITY;


-- 6. Block client access until security policies are ready
REVOKE ALL PRIVILEGES
ON TABLE
    public.workspaces,
    public.profiles,
    public.memberships,
    public.workspace_settings
FROM PUBLIC, anon, authenticated;


COMMIT;