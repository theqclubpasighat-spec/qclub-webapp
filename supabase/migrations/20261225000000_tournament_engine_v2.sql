-- ============================================================================
-- Q CLUB TOURNAMENT ENGINE V2 — ADDITIVE HARDENING & KNOCKOUT PROGRESSION
-- Target: Supabase PostgreSQL (public schema)
-- Safety: Strictly additive & idempotent. Does NOT drop tables or delete data.
-- Requires explicit owner approval before applying to production.
-- ============================================================================

BEGIN;

ALTER TABLE public.tournament_draw_fixtures
  ADD COLUMN IF NOT EXISTS best_of_frames integer NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS feeds_into_round integer,
  ADD COLUMN IF NOT EXISTS feeds_into_match integer,
  ADD COLUMN IF NOT EXISTS feeds_into_slot integer,
  ADD COLUMN IF NOT EXISTS completion_type text NOT NULL DEFAULT 'normal';

CREATE OR REPLACE FUNCTION public.qclub_advance_knockout_winner(
  p_draw_session_id uuid,
  p_completed_fixture_id uuid,
  p_winner_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_completed public.tournament_draw_fixtures%ROWTYPE;
  v_target public.tournament_draw_fixtures%ROWTYPE;
  v_has_any_link boolean;
  v_has_all_links boolean;
BEGIN
  IF p_draw_session_id IS NULL OR p_completed_fixture_id IS NULL OR coalesce(trim(p_winner_id), '') = '' THEN
    RAISE EXCEPTION 'INVALID_ADVANCEMENT_ARGS';
  END IF;

  SELECT * INTO v_completed
  FROM public.tournament_draw_fixtures
  WHERE id = p_completed_fixture_id AND draw_session_id = p_draw_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'COMPLETED_FIXTURE_NOT_FOUND';
  END IF;

  v_has_any_link :=
    v_completed.feeds_into_round IS NOT NULL
    OR v_completed.feeds_into_match IS NOT NULL
    OR v_completed.feeds_into_slot IS NOT NULL;
  v_has_all_links :=
    v_completed.feeds_into_round IS NOT NULL
    AND v_completed.feeds_into_match IS NOT NULL
    AND v_completed.feeds_into_slot IN (1, 2);

  IF v_has_any_link AND NOT v_has_all_links THEN
    RAISE EXCEPTION 'INVALID_PROGRESSION_METADATA';
  END IF;

  IF NOT v_has_all_links THEN
    IF v_completed.stage = 'final' THEN
      RETURN jsonb_build_object('ok', true, 'advanced', false, 'reason', 'FINAL_MATCH');
    END IF;
    IF v_completed.stage IN ('group', 'round_robin') THEN
      RETURN jsonb_build_object('ok', true, 'advanced', false, 'reason', 'GROUP_MATCH');
    END IF;
    RAISE EXCEPTION 'INVALID_PROGRESSION_METADATA';
  END IF;

  SELECT * INTO v_target
  FROM public.tournament_draw_fixtures
  WHERE draw_session_id = p_draw_session_id
    AND is_bye = false
    AND round_number = v_completed.feeds_into_round
    AND match_number = v_completed.feeds_into_match
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MISSING_DOWNSTREAM_FIXTURE';
  END IF;

  IF v_target.status IN ('in_progress', 'completed') THEN
    RAISE EXCEPTION 'DOWNSTREAM_MATCH_ALREADY_STARTED';
  END IF;

  IF v_completed.feeds_into_slot = 1 THEN
    IF v_target.player1_id = p_winner_id THEN
      RETURN jsonb_build_object('ok', true, 'advanced', false, 'idempotent', true, 'reason', 'ALREADY_ADVANCED', 'targetFixtureId', v_target.id);
    END IF;
    IF v_target.player1_id IS NOT NULL AND v_target.player1_id <> p_winner_id THEN
      RAISE EXCEPTION 'CONFLICTING_DOWNSTREAM_PLAYER';
    END IF;
    IF v_target.player2_id IS NOT NULL AND v_target.player2_id = p_winner_id THEN
      RAISE EXCEPTION 'CONFLICTING_DOWNSTREAM_PLAYER';
    END IF;
    UPDATE public.tournament_draw_fixtures SET player1_id = p_winner_id WHERE id = v_target.id;
  ELSE
    IF v_target.player2_id = p_winner_id THEN
      RETURN jsonb_build_object('ok', true, 'advanced', false, 'idempotent', true, 'reason', 'ALREADY_ADVANCED', 'targetFixtureId', v_target.id);
    END IF;
    IF v_target.player2_id IS NOT NULL AND v_target.player2_id <> p_winner_id THEN
      RAISE EXCEPTION 'CONFLICTING_DOWNSTREAM_PLAYER';
    END IF;
    IF v_target.player1_id IS NOT NULL AND v_target.player1_id = p_winner_id THEN
      RAISE EXCEPTION 'CONFLICTING_DOWNSTREAM_PLAYER';
    END IF;
    UPDATE public.tournament_draw_fixtures SET player2_id = p_winner_id WHERE id = v_target.id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'advanced', true, 'targetFixtureId', v_target.id);
END;
$$;

-- Single atomic transaction: completes fixture + records breaks + audit + advances knockout winner
CREATE OR REPLACE FUNCTION public.qclub_complete_and_advance_fixture(
  p_tournament_id text,
  p_tournament_name text,
  p_fixture_id uuid,
  p_match_id text,
  p_table_key text,
  p_player1_id text,
  p_player1_name text,
  p_player2_id text,
  p_player2_name text,
  p_score1 integer,
  p_score2 integer,
  p_highest_break1 integer,
  p_highest_break2 integer,
  p_winner_id text,
  p_completed_breaks jsonb DEFAULT '[]'::jsonb,
  p_actor_id text DEFAULT 'staff',
  p_actor_role text DEFAULT 'STAFF',
  p_allow_correction boolean DEFAULT false,
  p_correction_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_complete_res jsonb;
  v_session_id uuid;
  v_adv_res jsonb;
BEGIN
  v_complete_res := public.qclub_complete_tournament_fixture(
    p_tournament_id, p_tournament_name, p_fixture_id, p_match_id, p_table_key,
    p_player1_id, p_player1_name, p_player2_id, p_player2_name,
    p_score1, p_score2, p_highest_break1, p_highest_break2, p_winner_id,
    p_completed_breaks, p_actor_id, p_actor_role, p_allow_correction, p_correction_reason
  );

  SELECT draw_session_id INTO v_session_id
  FROM public.tournament_draw_fixtures
  WHERE id = p_fixture_id;

  v_adv_res := public.qclub_advance_knockout_winner(v_session_id, p_fixture_id, p_winner_id);

  RETURN v_complete_res || jsonb_build_object('advancement', v_adv_res);
END;
$$;

REVOKE ALL ON FUNCTION public.qclub_advance_knockout_winner(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_advance_knockout_winner(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.qclub_complete_and_advance_fixture(
  text, text, uuid, text, text, text, text, text, text, integer, integer, integer, integer, text, jsonb, text, text, boolean, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_complete_and_advance_fixture(
  text, text, uuid, text, text, text, text, text, text, integer, integer, integer, integer, text, jsonb, text, text, boolean, text
) TO service_role;

COMMIT;
