-- ============================================================================
-- Q CLUB TOURNAMENT ENGINE V5 — STALE INPUT GUARD & CROSS-TOURNAMENT OP ISOLATION
-- Target: Supabase PostgreSQL (public schema)
-- Safety: Strictly additive & backward-compatible. Does NOT drop or delete
-- any historical data. Requires explicit owner approval before production.
-- Addresses: P0-31 (Stale settlement lock) & P0-32 (Cross-tournament op collision)
-- ============================================================================

BEGIN;

-- 1. P0-31 & P0-32: Track authoritative input_digest on locked settlements
ALTER TABLE public.tournament_settlements
  ADD COLUMN IF NOT EXISTS input_digest text;

-- 2. P0-32: Replace qclub_lock_tournament_settlement with:
--    a) Cross-tournament operation_id collision rejection (OPERATION_ID_CONFLICT)
--    b) Same-tournament payload/status conflict rejection (OPERATION_ID_CONFLICT)
--    c) P0-31 post-advisory-lock authoritative state & fixture verification (SETTLEMENT_INPUT_CHANGED)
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
  v_other public.tournament_settlements%ROWTYPE;
  v_current_rev integer;
  v_new_id uuid;
  v_new_rev integer;
  v_settlement_mode text;
  v_active_session_id uuid;
  v_incomplete_count integer;
  v_is_knockout boolean;
  v_has_final_winner boolean;
  v_submitted_digest text;
  v_state jsonb;
  v_tournament jsonb;
  v_live_entry_fee numeric;
  v_live_rate numeric;
  v_live_unit text;
  v_live_winner_pct numeric;
  v_live_runner_pct numeric;
  v_live_actual_frames integer;
  v_live_walkovers integer;
  v_live_reg_count integer;
  v_live_pay_count integer;
  v_live_ref_count integer;
  v_live_adj_count integer;
  v_live_pay_sum numeric;
  v_live_ref_sum numeric;
  v_live_adj_sum numeric;
  v_live_champion_id text;
  v_live_runner_up_id text;
  v_fin_p1 text;
  v_fin_p2 text;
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

  v_submitted_digest := nullif(trim(coalesce(p_summary->>'inputDigest', '')), '');
  v_settlement_mode := lower(coalesce(nullif(trim(p_summary->>'settlementMode'), ''), 'final'));

  -- Acquire settlement lock for this tournament BEFORE reading authoritative state
  PERFORM pg_advisory_xact_lock(hashtext('settlement:' || p_tournament_id));

  -- P0-32: Check if this operation_id already belongs to a DIFFERENT tournament
  SELECT * INTO v_other
  FROM public.tournament_settlements
  WHERE operation_id = p_operation_id
    AND tournament_id <> p_tournament_id
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'OPERATION_ID_CONFLICT';
  END IF;

  -- P0-32: Same-tournament idempotency & conflict verification
  SELECT * INTO v_existing
  FROM public.tournament_settlements
  WHERE operation_id = p_operation_id
    AND tournament_id = p_tournament_id;
  IF FOUND THEN
    IF v_existing.status <> 'locked' THEN
      RAISE EXCEPTION 'OPERATION_ID_CONFLICT';
    END IF;
    IF (v_existing.input_digest IS NOT NULL AND v_submitted_digest IS NOT NULL AND v_existing.input_digest <> v_submitted_digest)
       OR (v_existing.summary->>'settlementMode' IS DISTINCT FROM p_summary->>'settlementMode')
       OR (v_existing.summary->>'confirmedNetCollection' IS DISTINCT FROM p_summary->>'confirmedNetCollection')
       OR (v_existing.summary->>'tableRevenue' IS DISTINCT FROM p_summary->>'tableRevenue')
       OR (v_existing.summary->>'distributablePrizePool' IS DISTINCT FROM p_summary->>'distributablePrizePool')
       OR (v_existing.summary->>'winnerPrize' IS DISTINCT FROM p_summary->>'winnerPrize')
       OR (v_existing.summary->>'runnerUpPrize' IS DISTINCT FROM p_summary->>'runnerUpPrize') THEN
      RAISE EXCEPTION 'OPERATION_ID_CONFLICT';
    END IF;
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

  -- P0-31: Re-read authoritative qclub_state INSIDE the advisory lock
  SELECT state INTO v_state
  FROM public.qclub_state
  WHERE key = 'main';

  IF v_state IS NULL THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  SELECT elem INTO v_tournament
  FROM jsonb_array_elements(coalesce(v_state->'tournaments', '[]'::jsonb)) AS elem
  WHERE elem->>'id' = p_tournament_id
  LIMIT 1;

  IF v_tournament IS NULL THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND';
  END IF;

  v_live_entry_fee := greatest(0, coalesce(nullif(v_tournament->>'entryFee', '')::numeric, 3000));
  v_live_rate := greatest(0, coalesce(nullif(v_tournament->>'tableChargeRate', '')::numeric, 200));
  v_live_unit := CASE
    WHEN lower(coalesce(v_tournament->>'tableChargeUnit', 'per_frame')) = 'per_match' THEN 'per_match'
    ELSE 'per_frame'
  END;
  v_live_winner_pct := coalesce(nullif(v_tournament->>'winnerPct', '')::numeric, 70);
  v_live_runner_pct := coalesce(nullif(v_tournament->>'runnerUpPct', '')::numeric, 30);

  IF (p_summary ? 'entryFee' AND (p_summary->>'entryFee')::numeric <> v_live_entry_fee)
     OR (p_summary ? 'tableChargeRate' AND (p_summary->>'tableChargeRate')::numeric <> v_live_rate)
     OR (p_summary ? 'tableChargeUnit' AND lower(coalesce(p_summary->>'tableChargeUnit', 'per_frame')) <> v_live_unit)
     OR (p_summary ? 'winnerPct' AND (p_summary->>'winnerPct')::numeric <> v_live_winner_pct)
     OR (p_summary ? 'runnerUpPct' AND (p_summary->>'runnerUpPct')::numeric <> v_live_runner_pct) THEN
    RAISE EXCEPTION 'SETTLEMENT_INPUT_CHANGED';
  END IF;

  v_live_reg_count := jsonb_array_length(coalesce(v_tournament->'registrations', '[]'::jsonb));
  v_live_pay_count := jsonb_array_length(coalesce(v_tournament->'paymentEvents', '[]'::jsonb));
  v_live_ref_count := jsonb_array_length(coalesce(v_tournament->'refundEvents', '[]'::jsonb));
  v_live_adj_count := jsonb_array_length(coalesce(v_tournament->'financialAdjustments', '[]'::jsonb));

  SELECT coalesce(sum(greatest(0, coalesce(nullif(e->>'amount', '')::numeric, 0))), 0)
  INTO v_live_pay_sum
  FROM jsonb_array_elements(coalesce(v_tournament->'paymentEvents', '[]'::jsonb)) AS e;

  SELECT coalesce(sum(greatest(0, coalesce(nullif(e->>'amount', '')::numeric, 0))), 0)
  INTO v_live_ref_sum
  FROM jsonb_array_elements(coalesce(v_tournament->'refundEvents', '[]'::jsonb)) AS e;

  SELECT coalesce(sum(coalesce(nullif(e->>'amount', '')::numeric, 0)), 0)
  INTO v_live_adj_sum
  FROM jsonb_array_elements(coalesce(v_tournament->'financialAdjustments', '[]'::jsonb)) AS e;

  IF (p_summary ? 'sourceCounts' AND (
        coalesce((p_summary->'sourceCounts'->>'registrations')::integer, -1) <> v_live_reg_count
        OR coalesce((p_summary->'sourceCounts'->>'paymentEvents')::integer, -1) <> v_live_pay_count
        OR coalesce((p_summary->'sourceCounts'->>'refundEvents')::integer, -1) <> v_live_ref_count
        OR coalesce((p_summary->'sourceCounts'->>'adjustments')::integer, -1) <> v_live_adj_count
        OR coalesce((p_summary->'sourceCounts'->>'paymentEventsRawSum')::numeric, -1) <> v_live_pay_sum
        OR coalesce((p_summary->'sourceCounts'->>'refundEventsRawSum')::numeric, -1) <> v_live_ref_sum
        OR coalesce((p_summary->'sourceCounts'->>'adjustmentsRawSum')::numeric, -1) <> v_live_adj_sum
      )) THEN
    RAISE EXCEPTION 'SETTLEMENT_INPUT_CHANGED';
  END IF;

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

    IF nullif(trim(coalesce(p_summary->>'activeDrawSessionId', '')), '') IS NOT NULL
       AND (p_summary->>'activeDrawSessionId')::uuid <> v_active_session_id THEN
      RAISE EXCEPTION 'SETTLEMENT_INPUT_CHANGED';
    END IF;

    SELECT count(*) INTO v_incomplete_count
    FROM public.tournament_draw_fixtures
    WHERE draw_session_id = v_active_session_id
      AND coalesce(is_bye, false) = false
      AND status <> 'completed';

    IF v_incomplete_count > 0 THEN
      RAISE EXCEPTION 'TOURNAMENT_NOT_COMPLETED';
    END IF;

    SELECT
      coalesce(sum(CASE
        WHEN coalesce(is_bye, false) = true OR lower(coalesce(completion_type, 'normal')) = 'walkover' THEN 0
        ELSE greatest(0, coalesce(actual_frames_played, 0))
      END), 0),
      count(*) FILTER (WHERE coalesce(is_bye, false) = false AND lower(coalesce(completion_type, 'normal')) = 'walkover')
    INTO v_live_actual_frames, v_live_walkovers
    FROM public.tournament_draw_fixtures
    WHERE draw_session_id = v_active_session_id;

    IF (p_summary ? 'actualFramesPlayed' AND (p_summary->>'actualFramesPlayed')::integer <> v_live_actual_frames)
       OR (p_summary ? 'walkoverCount' AND (p_summary->>'walkoverCount')::integer <> v_live_walkovers) THEN
      RAISE EXCEPTION 'SETTLEMENT_INPUT_CHANGED';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.tournament_draw_fixtures
      WHERE draw_session_id = v_active_session_id
        AND feeds_into_match IS NOT NULL
    ) INTO v_is_knockout;

    IF v_is_knockout THEN
      SELECT winner_id, player1_id, player2_id
      INTO v_live_champion_id, v_fin_p1, v_fin_p2
      FROM public.tournament_draw_fixtures
      WHERE draw_session_id = v_active_session_id
        AND feeds_into_match IS NULL
        AND coalesce(is_bye, false) = false
        AND status = 'completed'
        AND winner_id IS NOT NULL
      ORDER BY coalesce(round_number, 0) DESC
      LIMIT 1;

      v_has_final_winner := FOUND;
      IF NOT v_has_final_winner THEN
        RAISE EXCEPTION 'CHAMPION_NOT_DECLARED';
      END IF;

      v_live_runner_up_id := CASE
        WHEN v_live_champion_id = v_fin_p1 THEN nullif(trim(coalesce(v_fin_p2, '')), '')
        WHEN v_live_champion_id = v_fin_p2 THEN nullif(trim(coalesce(v_fin_p1, '')), '')
        ELSE NULL
      END;

      IF (nullif(trim(coalesce(p_summary->>'championId', '')), '') IS DISTINCT FROM v_live_champion_id)
         OR (nullif(trim(coalesce(p_summary->>'runnerUpId', '')), '') IS DISTINCT FROM v_live_runner_up_id) THEN
        RAISE EXCEPTION 'SETTLEMENT_INPUT_CHANGED';
      END IF;
    END IF;
  END IF;

  v_new_rev := v_current_rev + 1;

  INSERT INTO public.tournament_settlements (
    tournament_id, operation_id, revision, status, summary,
    payment_refs, fixture_refs, locked_by, supersedes_settlement_id, input_digest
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
    p_supersedes_id,
    v_submitted_digest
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
      'settlementMode', v_settlement_mode,
      'inputDigest', v_submitted_digest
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

REVOKE ALL ON FUNCTION public.qclub_lock_tournament_settlement(
  text, text, integer, jsonb, jsonb, jsonb, text, text, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_lock_tournament_settlement(
  text, text, integer, jsonb, jsonb, jsonb, text, text, uuid
) TO service_role;

COMMIT;
