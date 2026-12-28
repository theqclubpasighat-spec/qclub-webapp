-- ============================================================================
-- Q CLUB TOURNAMENT ENGINE V3 — WALKOVER/FRAME ACCOUNTING & SETTLEMENT LOCKING
-- Target: Supabase PostgreSQL (public schema)
-- Safety: Strictly additive & backward-compatible. Does NOT drop or delete
-- any historical data. Requires explicit owner approval before production.
-- ============================================================================

BEGIN;

-- 1. P0-16: Separate actual physically played frames from official awarded match score
ALTER TABLE public.tournament_draw_fixtures
  ADD COLUMN IF NOT EXISTS actual_frames_played integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS played_frame_history jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 2. P1-23: Durable, immutable, concurrency-safe tournament settlements table
CREATE TABLE IF NOT EXISTS public.tournament_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id text NOT NULL,
  operation_id text NOT NULL UNIQUE,
  revision integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'locked'
    CHECK (status IN ('locked', 'superseded', 'reversed')),
  summary jsonb NOT NULL,
  payment_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  fixture_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  locked_by text NOT NULL,
  locked_at timestamptz NOT NULL DEFAULT now(),
  reversed_by text,
  reversed_at timestamptz,
  reversal_reason text,
  supersedes_settlement_id uuid REFERENCES public.tournament_settlements(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tournament_settlements_active_locked
  ON public.tournament_settlements (tournament_id)
  WHERE status = 'locked';

ALTER TABLE public.tournament_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tournament_settlements FROM anon, authenticated;

-- 3. P0-16: Update qclub_complete_and_advance_fixture to persist completion_type,
-- actual_frames_played, and played_frame_history atomically (backward-compatible defaults)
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
  v_complete_res jsonb;
  v_session_id uuid;
  v_adv_res jsonb;
  v_norm_type text;
  v_actual_frames integer;
BEGIN
  v_norm_type := lower(coalesce(nullif(trim(p_completion_type), ''), 'normal'));
  IF v_norm_type NOT IN ('normal', 'walkover', 'concession', 'abandoned') THEN
    RAISE EXCEPTION 'INVALID_COMPLETION_TYPE';
  END IF;

  IF v_norm_type = 'walkover' THEN
    v_actual_frames := 0;
  ELSIF p_actual_frames_played IS NOT NULL AND p_actual_frames_played >= 0 THEN
    v_actual_frames := p_actual_frames_played;
  ELSIF jsonb_typeof(coalesce(p_frame_history, '[]'::jsonb)) = 'array'
        AND jsonb_array_length(coalesce(p_frame_history, '[]'::jsonb)) > 0 THEN
    v_actual_frames := jsonb_array_length(p_frame_history);
  ELSE
    v_actual_frames := greatest(0, coalesce(p_score1, 0) + coalesce(p_score2, 0));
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

  SELECT draw_session_id INTO v_session_id
  FROM public.tournament_draw_fixtures
  WHERE id = p_fixture_id;

  v_adv_res := public.qclub_advance_knockout_winner(v_session_id, p_fixture_id, p_winner_id);

  RETURN v_complete_res || jsonb_build_object(
    'completionType', v_norm_type,
    'actualFramesPlayed', v_actual_frames,
    'advancement', v_adv_res
  );
END;
$$;

-- 4. P1-23: Server-side transactional settlement lock with revision & concurrency guard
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
  RETURNING * INTO v_existing;

  INSERT INTO public.tournament_draw_audit_log (
    tournament_id, actor_role, action, details
  )
  VALUES (
    p_tournament_id,
    'ADMIN',
    'SETTLEMENT_LOCKED',
    jsonb_build_object('settlementId', v_existing.id, 'revision', v_new_rev, 'operationId', p_operation_id)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'settlement', to_jsonb(v_existing)
  );
END;
$$;

-- 5. P1-23: Authorized settlement reversal (never deletes or overwrites original)
CREATE OR REPLACE FUNCTION public.qclub_reverse_tournament_settlement(
  p_tournament_id text,
  p_settlement_id uuid,
  p_reason text,
  p_actor_id text DEFAULT 'ADMIN',
  p_actor_role text DEFAULT 'ADMIN'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.tournament_settlements%ROWTYPE;
BEGIN
  IF upper(coalesce(p_actor_role, '')) <> 'ADMIN' THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED_FOR_SETTLEMENT_REVERSAL';
  END IF;
  IF length(trim(coalesce(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'REVERSAL_REASON_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('settlement:' || p_tournament_id));

  SELECT * INTO v_row
  FROM public.tournament_settlements
  WHERE id = p_settlement_id AND tournament_id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND';
  END IF;
  IF v_row.status <> 'locked' THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_LOCKED';
  END IF;

  UPDATE public.tournament_settlements
  SET
    status = 'reversed',
    reversed_by = coalesce(nullif(trim(p_actor_id), ''), 'ADMIN'),
    reversed_at = now(),
    reversal_reason = trim(p_reason)
  WHERE id = p_settlement_id
  RETURNING * INTO v_row;

  INSERT INTO public.tournament_draw_audit_log (
    tournament_id, actor_role, action, reason, details
  )
  VALUES (
    p_tournament_id,
    'ADMIN',
    'SETTLEMENT_REVERSED',
    trim(p_reason),
    jsonb_build_object('settlementId', v_row.id, 'revision', v_row.revision)
  );

  RETURN jsonb_build_object('ok', true, 'settlement', to_jsonb(v_row));
END;
$$;

REVOKE ALL ON FUNCTION public.qclub_complete_and_advance_fixture(
  text, text, uuid, text, text, text, text, text, text, integer, integer, integer, integer, text, jsonb, text, text, boolean, text, text, integer, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_complete_and_advance_fixture(
  text, text, uuid, text, text, text, text, text, text, integer, integer, integer, integer, text, jsonb, text, text, boolean, text, text, integer, jsonb
) TO service_role;

REVOKE ALL ON FUNCTION public.qclub_lock_tournament_settlement(
  text, text, integer, jsonb, jsonb, jsonb, text, text, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_lock_tournament_settlement(
  text, text, integer, jsonb, jsonb, jsonb, text, text, uuid
) TO service_role;

REVOKE ALL ON FUNCTION public.qclub_reverse_tournament_settlement(
  text, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_reverse_tournament_settlement(
  text, uuid, text, text, text
) TO service_role;

COMMIT;
