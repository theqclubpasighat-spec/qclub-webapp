-- ============================================================================
-- Q CLUB TOURNAMENT DRAW OF LOTS ENGINE — PROPOSED RELATIONAL SCHEMA
-- Status: PROPOSAL ONLY (Do not execute without explicit owner approval)
-- Target: Supabase PostgreSQL (public schema)
-- Financial Isolation: Does NOT touch QclubLedger or payment_orders.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.tournament_draw_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'committed', 'drawn', 'locked', 'cancelled')),
  draw_mode text NOT NULL
    CHECK (draw_mode IN ('random', 'seeded', 'separated_seed', 'knockout', 'tie_breaker')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  participant_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  commitment_hash text NOT NULL,
  revealed_secret text,
  draw_order jsonb NOT NULL DEFAULT '[]'::jsonb,
  initiated_by text NOT NULL,
  locked_at timestamptz,
  cancelled_reason text,
  cancelled_by text,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tournament_id, version)
);

-- Prevent concurrent draws from creating multiple active sessions for the same tournament
CREATE UNIQUE INDEX IF NOT EXISTS idx_draw_one_active_per_tournament
  ON public.tournament_draw_sessions (tournament_id)
  WHERE status IN ('committed', 'drawn', 'locked');

CREATE TABLE IF NOT EXISTS public.tournament_draw_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draw_session_id uuid NOT NULL REFERENCES public.tournament_draw_sessions(id) ON DELETE CASCADE,
  group_name text NOT NULL,
  target_capacity integer NOT NULL CHECK (target_capacity >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (draw_session_id, group_name)
);

CREATE TABLE IF NOT EXISTS public.tournament_draw_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draw_session_id uuid NOT NULL REFERENCES public.tournament_draw_sessions(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES public.tournament_draw_groups(id) ON DELETE CASCADE,
  player_id text NOT NULL,
  player_name text NOT NULL,
  photo_url text,
  club_region text,
  seed_rank integer,
  draw_position integer NOT NULL CHECK (draw_position >= 1),
  slot_index integer NOT NULL CHECK (slot_index >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (draw_session_id, player_id),
  UNIQUE (draw_session_id, draw_position),
  UNIQUE (group_id, slot_index)
);

CREATE TABLE IF NOT EXISTS public.tournament_draw_fixtures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draw_session_id uuid NOT NULL REFERENCES public.tournament_draw_sessions(id) ON DELETE CASCADE,
  group_id uuid REFERENCES public.tournament_draw_groups(id) ON DELETE CASCADE,
  stage text NOT NULL
    CHECK (stage IN ('group', 'round_of_16', 'quarterfinal', 'semifinal', 'final', 'knockout')),
  round_number integer NOT NULL CHECK (round_number >= 1),
  match_number integer NOT NULL CHECK (match_number >= 1),
  player1_id text,
  player2_id text,
  table_number text,
  is_bye boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'live', 'completed', 'void')),
  winner_id text,
  score1 integer NOT NULL DEFAULT 0,
  score2 integer NOT NULL DEFAULT 0,
  highest_break1 integer NOT NULL DEFAULT 0,
  highest_break2 integer NOT NULL DEFAULT 0,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (draw_session_id, group_id, stage, round_number, match_number)
);

CREATE TABLE IF NOT EXISTS public.tournament_draw_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draw_session_id uuid REFERENCES public.tournament_draw_sessions(id) ON DELETE SET NULL,
  tournament_id text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Strict Row Level Security: service_role only (public reads served via /api/snooker/v1 projections)
ALTER TABLE public.tournament_draw_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_draw_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_draw_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_draw_fixtures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournament_draw_audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tournament_draw_sessions FROM anon, authenticated;
REVOKE ALL ON public.tournament_draw_groups FROM anon, authenticated;
REVOKE ALL ON public.tournament_draw_allocations FROM anon, authenticated;
REVOKE ALL ON public.tournament_draw_fixtures FROM anon, authenticated;
REVOKE ALL ON public.tournament_draw_audit_log FROM anon, authenticated;

COMMIT;
