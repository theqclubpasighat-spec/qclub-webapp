-- ============================================================================
-- Q Club Pasighat — Live Snooker Scoreboard & Tournament Display Schema
-- STATUS: PROPOSED ONLY — DO NOT EXECUTE WITHOUT OWNER APPROVAL
-- Keeps all tournament/snooker scoring separate from QclubLedger financial tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.snooker_tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  edition TEXT,
  venue TEXT NOT NULL DEFAULT 'The Q Club Pasighat',
  format TEXT NOT NULL DEFAULT 'group_knockout' CHECK (format IN ('group_round_robin', 'knockout', 'group_knockout', 'league')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'registration', 'live', 'completed', 'archived')),
  ranking_rules JSONB NOT NULL DEFAULT '{"tieBreakOrder":["points","framesDiff","framesWon","highestBreak"],"pointsPerWin":2}'::jsonb,
  start_date DATE,
  end_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.snooker_tournament_matches (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES public.snooker_tournaments(id) ON DELETE CASCADE,
  table_key TEXT NOT NULL,
  round_label TEXT,
  best_of_frames INTEGER NOT NULL DEFAULT 3 CHECK (best_of_frames >= 1),
  player1_id TEXT NOT NULL,
  player1_name TEXT NOT NULL,
  player2_id TEXT NOT NULL,
  player2_name TEXT NOT NULL,
  player1_frames INTEGER NOT NULL DEFAULT 0,
  player2_frames INTEGER NOT NULL DEFAULT 0,
  current_frame INTEGER NOT NULL DEFAULT 1,
  active_player SMALLINT NOT NULL DEFAULT 1 CHECK (active_player IN (1, 2)),
  player1_score INTEGER NOT NULL DEFAULT 0,
  player2_score INTEGER NOT NULL DEFAULT 0,
  current_break INTEGER NOT NULL DEFAULT 0,
  player1_highest_break INTEGER NOT NULL DEFAULT 0,
  player2_highest_break INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'ready', 'live', 'frame_completed', 'completed', 'suspended', 'abandoned')),
  referee_staff_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  scheduled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.snooker_match_frames (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES public.snooker_tournament_matches(id) ON DELETE CASCADE,
  frame_number INTEGER NOT NULL CHECK (frame_number >= 1),
  player1_score INTEGER NOT NULL DEFAULT 0,
  player2_score INTEGER NOT NULL DEFAULT 0,
  winner_player_id TEXT,
  completed_at TIMESTAMPTZ,
  UNIQUE (match_id, frame_number)
);

CREATE TABLE IF NOT EXISTS public.snooker_scoring_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES public.snooker_tournament_matches(id) ON DELETE CASCADE,
  frame_number INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('POT', 'FOUL', 'FREE_BALL', 'END_VISIT', 'UNDO', 'CORRECTION', 'COMPLETE_FRAME', 'SET_STATUS')),
  player_slot SMALLINT CHECK (player_slot IN (1, 2)),
  points_delta INTEGER NOT NULL DEFAULT 0,
  previous_value JSONB,
  new_value JSONB,
  reason TEXT,
  actor_staff_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.snooker_completed_breaks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id TEXT NOT NULL REFERENCES public.snooker_tournaments(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES public.snooker_tournament_matches(id) ON DELETE CASCADE,
  table_key TEXT NOT NULL,
  frame_number INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  break_score INTEGER NOT NULL CHECK (break_score > 0),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_snooker_breaks_tournament_score ON public.snooker_completed_breaks (tournament_id, break_score DESC);
CREATE INDEX IF NOT EXISTS idx_snooker_matches_tournament_status ON public.snooker_tournament_matches (tournament_id, status);

CREATE TABLE IF NOT EXISTS public.snooker_tournament_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id TEXT NOT NULL REFERENCES public.snooker_tournaments(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'notice' CHECK (category IN ('match', 'next_match', 'notice', 'sponsor')),
  message TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Strict RLS: deny direct anon/authenticated access; all writes via server service_role
ALTER TABLE public.snooker_tournaments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snooker_tournament_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snooker_match_frames ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snooker_scoring_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snooker_completed_breaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snooker_tournament_announcements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.snooker_tournaments FROM anon, authenticated;
REVOKE ALL ON public.snooker_tournament_matches FROM anon, authenticated;
REVOKE ALL ON public.snooker_match_frames FROM anon, authenticated;
REVOKE ALL ON public.snooker_scoring_events FROM anon, authenticated;
REVOKE ALL ON public.snooker_completed_breaks FROM anon, authenticated;
REVOKE ALL ON public.snooker_tournament_announcements FROM anon, authenticated;
