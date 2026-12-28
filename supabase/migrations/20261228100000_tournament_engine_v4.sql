-- ============================================================================
-- Q CLUB TOURNAMENT ENGINE V4 — SETTLEMENT COMPLETION GUARD & LOCK IMMUTABILITY
-- Target: Supabase PostgreSQL (public schema)
-- Safety: Strictly additive & backward-compatible. Does NOT drop or delete
-- any historical data. Requires explicit owner approval before production.
-- Addresses: P0-25 (Premature settlement lock) & P0-27 (Post-lock mutation)
-- ============================================================================

BEGIN;

-- 1. P0-27: Harden qclub_complete_and_advance_fixture against:
--    a) Contradictory actual_frames_played / frame_history / score inputs
--    b) Mutating completion_type, actual_frames_played, or played_frame_history on idempotent retries
--    c) Mutating financially material fixture fields after settlement is locked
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
  p_correction_reason text DEFAULT NULL,
  p_completion_type text DEFAULT 'normal',
  p_actual_frames_played integer DEFAULT NULL,
  p_frame_history jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fixture public.tournament_draw_fixtures%ROWTYPE;
  v_complete_res jsonb;
  v_session_id uuid;
  v_adv_res jsonb;
  v_norm_type text;
  v_actual_frames integer;
  v_history_len integer;
  v_expected_frames integer;
  v_settlement_locked boolean;
  v_existing_history_len integer;
BEGIN
  v_norm_type := lower(coalesce(nullif(trim(p_completion_type), ''), 'normal'));
  IF v_norm_type NOT IN ('normal', 'walkover', 'concession', 'abandoned') THEN
    RAISE EXCEPTION 'INVALID_COMPLETION_TYPE';
  END IF;

  v_history_len := CASE
    WHEN jsonb_typeof(coalesce(p_frame_history, '[]'::jsonb)) = 'array'
      THEN jsonb_array_length(coalesce(p_frame_history, '[]'::jsonb))
    ELSE 0
  END;
  v_expected_frames := greatest(0, coalesce(p_score1, 0) + coalesce(p_score2, 0));

  IF v_norm_type = 'walkover' THEN
    IF p_actual_frames_played IS NOT NULL AND p_actual_frames_played <> 0 THEN
      RAISE EXCEPTION 'INVALID_ACTUAL_FRAMES_FOR_WALKOVER';
    END IF;
    v_actual_frames := 0;
  ELSIF v_norm_type = 'normal' THEN
    IF p_actual_frames_played IS NOT NULL THEN
      IF p_actual_frames_played < 0 THEN
        RAISE EXCEPTION 'INVALID_ACTUAL_FRAMES';
      END IF;
      IF v_history_len > 0 AND p_actual_frames_played <> v_history_len THEN
        RAISE EXCEPTION 'INCONSISTENT_FRAME_HISTORY';
      END IF;
      IF p_actual_frames_played <> v_expected_frames THEN
        RAISE EXCEPTION 'INCONSISTENT_ACTUAL_FRAMES_SCORE';
      END IF;
      v_actual_frames := p_actual_frames_played;
    ELSIF v_history_len > 0 THEN
      v_actual_frames := v_history_len;
    ELSE
      v_actual_frames := v_expected_frames;
    END IF;
  ELSE
    -- concession or abandoned
    IF p_actual_frames_played IS NOT NULL THEN
      IF p_actual_frames_played < 0 THEN
        RAISE EXCEPTION 'INVALID_ACTUAL_FRAMES';
      END IF;
      IF v_history_len > 0 AND p_actual_frames_played < v_history_len THEN
        RAISE EXCEPTION 'INCONSISTENT_FRAME_HISTORY';
      END IF;
      v_actual_frames := p_actual_frames_played;
    ELSIF v_history_len > 0 THEN
      v_actual_frames := v_history_len;
    ELSE
      v_actual_frames := v_expected_frames;
    END IF;
  END IF;

  -- Serialize against concurrent settlement lock operations for this tournament
  PERFORM pg_advisory_xact_lock(hashtext('settlement:' || coalesce(p_tournament_id, '')));

  SELECT * INTO v_fixture
  FROM public.tournament_draw_fixtures
  WHERE id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIXTURE_NOT_FOUND';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.tournament_settlements
    WHERE tournament_id = p_tournament_id AND status = 'locked'
  ) INTO v_settlement_locked;

  -- If already completed and not an explicit correction, verify idempotent retry without mutating anything
  IF v_fixture.status = 'completed' AND NOT coalesce(p_allow_correction, false) THEN
    v_complete_res := public.qclub_complete_tournament_fixture(
      p_tournament_id, p_tournament_name, p_fixture_id, p_match_id, p_table_key,
      p_player1_id, p_player1_name, p_player2_id, p_player2_name,
      p_score1, p_score2, p_highest_break1, p_highest_break2, p_winner_id,
      p_completed_breaks, p_actor_id, p_actor_role, false, p_correction_reason
    );

    v_existing_history_len := CASE
      WHEN jsonb_typeof(coalesce(v_fixture.played_frame_history, '[]'::jsonb)) = 'array'
        THEN jsonb_array_length(coalesce(v_fixture.played_frame_history, '[]'::jsonb))
      ELSE 0
    END;

    IF coalesce(v_fixture.completion_type, 'normal') <> v_norm_type
       OR coalesce(v_fixture.actual_frames_played, 0) <> v_actual_frames
       OR (v_history_len > 0 AND v_existing_history_len > 0 AND v_history_len <> v_existing_history_len) THEN
      RAISE EXCEPTION 'CONFLICTING_COMPLETION_RETRY';
    END IF;

    RETURN v_complete_res || jsonb_build_object(
      'completionType', coalesce(v_fixture.completion_type, 'normal'),
      'actualFramesPlayed', coalesce(v_fixture.actual_frames_played, 0),
      'advancement', jsonb_build_object('ok', true, 'idempotent', true)
    );
  END IF;

  -- Reject new completions or corrections once settlement is locked
  IF v_settlement_locked THEN
    RAISE EXCEPTION 'SETTLEMENT_ALREADY_LOCKED';
  END IF;

  v_complete_res := public.qclub_complete_tournament_fixture(
    p_tournament_id, p_tournament_name, p_fixture_id, p_match_id, p_table_key,
    p_player1_id, p_player1_name, p_player2_id, p_player2_name,
    p_score1, p_score2, p_highest_break1, p_highest_break2, p_winner_id,
    p_completed_breaks, p_actor_id, p_actor_role, p_allow_correction, p_correction_reason
  );

  UPDATE public.tournament_draw_fixtures
  SET
    completion_type = v_norm_type,
    actual_frames_played = v_actual_frames,
    played_frame_history = coalesce(p_frame_history, '[]'::jsonb)
  WHERE id = p_fixture_id;

  v_session_id := v_fixture.draw_session_id;
  v_adv_res := public.qclub_advance_knockout_winner(v_session_id, p_fixture_id, p_winner_id);

  RETURN v_complete_res || jsonb_build_object(
    'completionType', v_norm_type,
    'actualFramesPlayed', v_actual_frames,
    'advancement', v_adv_res
  );
END;
$$;

-- 2. P0-25: Enforce tournament completion in qclub_lock_tournament_settlement
CREATE OR REPLACE FUNCTION public.qclub_lock_tournament_settlement(
  p_tournament_id text,
  p_operation_id text,
  p_expected_revision integer,
  p_summary jsonb,
  p_payment_refs jsonb DEFAULT '[]'::jsonb,
  p_fixture_refs jsonb DEFAULT '[]'::jsonb,
  p_actor_id text DEFAULT 'ADMIN',
  p_actor_role text DEFAULT 'ADMIN',
  p_supersedes_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.tournament_settlements%ROWTYPE;
  v_current_rev integer;
  v_new_id uuid;
  v_new_rev integer;
  v_settlement_mode text;
  v_active_session_id uuid;
  v_incomplete_count integer;
  v_is_knockout boolean;
  v_has_final_winner boolean;
BEGIN
  IF coalesce(trim(p_tournament_id), '') = '' THEN
    RAISE EXCEPTION 'TOURNAMENT_ID_REQUIRED';
  END IF;
  IF coalesce(trim(p_operation_id), '') = '' THEN
    RAISE EXCEPTION 'OPERATION_ID_REQUIRED';
  END IF;
  IF upper(coalesce(p_actor_role, '')) <> 'ADMIN' THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED_FOR_SETTLEMENT_LOCK';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('settlement:' || p_tournament_id));

  -- Idempotency: exact same operation_id returns previously committed row
  SELECT * INTO v_existing
  FROM public.tournament_settlements
  WHERE operation_id = p_operation_id;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'settlement', to_jsonb(v_existing)
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tournament_settlements
    WHERE tournament_id = p_tournament_id AND status = 'locked'
  ) THEN
    RAISE EXCEPTION 'SETTLEMENT_ALREADY_LOCKED';
  END IF;

  SELECT coalesce(max(revision), 0) INTO v_current_rev
  FROM public.tournament_settlements
  WHERE tournament_id = p_tournament_id;

  IF p_expected_revision IS NOT NULL AND p_expected_revision <> v_current_rev THEN
    RAISE EXCEPTION 'SETTLEMENT_REVISION_CONFLICT';
  END IF;

  v_settlement_mode := lower(coalesce(nullif(trim(p_summary->>'settlementMode'), ''), 'final'));

  IF v_settlement_mode <> 'cancelled_refund_only' THEN
    SELECT id INTO v_active_session_id
    FROM public.tournament_draw_sessions
    WHERE tournament_id = p_tournament_id
      AND status <> 'cancelled'
    ORDER BY version DESC
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'DRAW_NOT_FOUND_FOR_SETTLEMENT';
    END IF;

    SELECT count(*) INTO v_incomplete_count
    FROM public.tournament_draw_fixtures
    WHERE draw_session_id = v_active_session_id
      AND coalesce(is_bye, false) = false
      AND status <> 'completed';

    IF v_incomplete_count > 0 THEN
      RAISE EXCEPTION 'TOURNAMENT_NOT_COMPLETED';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.tournament_draw_fixtures
      WHERE draw_session_id = v_active_session_id
        AND feeds_into_match IS NOT NULL
    ) INTO v_is_knockout;

    IF v_is_knockout THEN
      SELECT EXISTS (
        SELECT 1 FROM public.tournament_draw_fixtures
        WHERE draw_session_id = v_active_session_id
          AND feeds_into_match IS NULL
          AND coalesce(is_bye, false) = false
          AND status = 'completed'
          AND winner_id IS NOT NULL
      ) INTO v_has_final_winner;

      IF NOT v_has_final_winner THEN
        RAISE EXCEPTION 'CHAMPION_NOT_DECLARED';
      END IF;
    END IF;
  END IF;

  v_new_rev := v_current_rev + 1;

  INSERT INTO public.tournament_settlements (
    tournament_id, operation_id, revision, status, summary,
    payment_refs, fixture_refs, locked_by, supersedes_settlement_id
  )
  VALUES (
    p_tournament_id,
    p_operation_id,
    v_new_rev,
    'locked',
    p_summary,
    coalesce(p_payment_refs, '[]'::jsonb),
    coalesce(p_fixture_refs, '[]'::jsonb),
    coalesce(nullif(trim(p_actor_id), ''), 'ADMIN'),
    p_supersedes_id
  )
  RETURNING id INTO v_new_id;

  INSERT INTO public.tournament_draw_audit_log (
    tournament_id, actor_role, action, details
  )
  VALUES (
    p_tournament_id,
    'ADMIN',
    'SETTLEMENT_LOCKED',
    jsonb_build_object(
      'settlementId', v_new_id,
      'operationId', p_operation_id,
      'revision', v_new_rev,
      'actorId', coalesce(nullif(trim(p_actor_id), ''), 'ADMIN'),
      'settlementMode', v_settlement_mode
    )
  );

  SELECT * INTO v_existing
  FROM public.tournament_settlements
  WHERE id = v_new_id;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'settlement', to_jsonb(v_existing)
  );
END;
$$;

COMMIT;
