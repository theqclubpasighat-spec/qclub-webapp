-- ============================================================================
-- Q CLUB AI SNOOKER COMMENTATORS — ISOLATED COMMENTARY SCHEMA
-- Target: Supabase PostgreSQL (public schema)
-- Isolation: Never writes to QclubLedger, bills, or snooker scoring tables.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.commentary_settings (
  id text PRIMARY KEY DEFAULT 'main',
  enabled boolean NOT NULL DEFAULT false,
  emergency_mute boolean NOT NULL DEFAULT false,
  commentator_mode text NOT NULL DEFAULT 'both'
    CHECK (commentator_mode IN ('both', 'a', 'b')),
  style text NOT NULL DEFAULT 'balanced'
    CHECK (style IN ('balanced', 'professional', 'entertainment')),
  language text NOT NULL DEFAULT 'en'
    CHECK (language IN ('en', 'hi')),
  destination text NOT NULL DEFAULT 'both'
    CHECK (destination IN ('club', 'livestream', 'both')),
  captions_enabled boolean NOT NULL DEFAULT true,
  master_volume numeric(3,2) NOT NULL DEFAULT 0.85 CHECK (master_volume >= 0 AND master_volume <= 1),
  commentary_volume numeric(3,2) NOT NULL DEFAULT 0.90 CHECK (commentary_volume >= 0 AND commentary_volume <= 1),
  daily_budget_usd numeric(8,4) NOT NULL DEFAULT 2.0000 CHECK (daily_budget_usd >= 0),
  spent_today_usd numeric(8,4) NOT NULL DEFAULT 0.0000 CHECK (spent_today_usd >= 0),
  budget_date date NOT NULL DEFAULT CURRENT_DATE,
  updated_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.commentary_settings (id) VALUES ('main') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.commentary_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  table_key text NOT NULL CHECK (table_key IN ('t1', 't2', 'tournament')),
  tournament_id text,
  fixture_id text,
  match_id text,
  revision integer NOT NULL DEFAULT 0,
  event_type text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('HIGH', 'MEDIUM', 'LOW')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'generated', 'cancelled', 'skipped', 'failed')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_commentary_events_table_rev
  ON public.commentary_events (table_key, match_id, revision DESC);

CREATE TABLE IF NOT EXISTS public.commentary_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid REFERENCES public.commentary_events(id) ON DELETE SET NULL,
  table_key text NOT NULL CHECK (table_key IN ('t1', 't2', 'tournament')),
  tournament_id text,
  match_id text,
  revision integer NOT NULL DEFAULT 0,
  speaker text NOT NULL CHECK (speaker IN ('A', 'B', 'BOTH')),
  event_type text NOT NULL,
  script_lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  script_text text NOT NULL,
  audio_status text NOT NULL DEFAULT 'pending'
    CHECK (audio_status IN ('pending', 'ready', 'fallback', 'muted', 'failed')),
  playback_status text NOT NULL DEFAULT 'queued'
    CHECK (playback_status IN ('queued', 'playing', 'played', 'cancelled')),
  estimated_cost_usd numeric(8,5) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_commentary_history_recent
  ON public.commentary_history (created_at DESC);

ALTER TABLE public.commentary_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commentary_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commentary_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.commentary_settings FROM anon, authenticated;
REVOKE ALL ON public.commentary_events FROM anon, authenticated;
REVOKE ALL ON public.commentary_history FROM anon, authenticated;

COMMIT;
