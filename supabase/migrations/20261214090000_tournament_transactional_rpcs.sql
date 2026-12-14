-- ============================================================================
-- Q CLUB TOURNAMENT RELIABILITY — TRANSACTIONAL RPCs
-- Target: Supabase PostgreSQL (public schema)
-- Financial Isolation: Does NOT touch QclubLedger, bills, or payment_orders.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.qclub_complete_tournament_fixture(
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
  v_fixture public.tournament_draw_fixtures%ROWTYPE;
  v_session_tournament_id text;
  v_session_status text;
  v_match_id text;
  v_break jsonb;
  v_break_player_id text;
  v_break_score integer;
  v_break_frame integer;
  v_prev_snapshot jsonb;
BEGIN
  IF coalesce(trim(p_tournament_id), '') = '' THEN
    RAISE EXCEPTION 'TOURNAMENT_ID_REQUIRED';
  END IF;
  IF p_fixture_id IS NULL THEN
    RAISE EXCEPTION 'FIXTURE_ID_REQUIRED';
  END IF;
  IF p_score1 IS NULL OR p_score2 IS NULL OR p_score1 < 0 OR p_score2 < 0 THEN
    RAISE EXCEPTION 'INVALID_NEGATIVE_SCORE';
  END IF;
  IF p_score1 = p_score2 THEN
    RAISE EXCEPTION 'TIE_MATCH_SCORE_INVALID';
  END IF;
  IF p_highest_break1 IS NULL OR p_highest_break2 IS NULL
     OR p_highest_break1 < 0 OR p_highest_break2 < 0
     OR p_highest_break1 > 155 OR p_highest_break2 > 155 THEN
    RAISE EXCEPTION 'INVALID_HIGHEST_BREAK';
  END IF;

  SELECT f.*
    INTO v_fixture
  FROM public.tournament_draw_fixtures f
  WHERE f.id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIXTURE_NOT_FOUND';
  END IF;

  SELECT s.tournament_id, s.status
    INTO v_session_tournament_id, v_session_status
  FROM public.tournament_draw_sessions s
  WHERE s.id = v_fixture.draw_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAW_SESSION_NOT_ACTIVE';
  END IF;
  IF v_session_tournament_id <> p_tournament_id THEN
    RAISE EXCEPTION 'FIXTURE_TOURNAMENT_MISMATCH';
  END IF;
  IF v_session_status NOT IN ('committed', 'drawn', 'locked') THEN
    RAISE EXCEPTION 'DRAW_SESSION_NOT_ACTIVE';
  END IF;
  IF v_fixture.is_bye THEN
    RAISE EXCEPTION 'CANNOT_COMPLETE_BYE_FIXTURE';
  END IF;
  IF v_fixture.player1_id IS NULL OR v_fixture.player2_id IS NULL
     OR v_fixture.player1_id <> p_player1_id
     OR v_fixture.player2_id <> p_player2_id THEN
    RAISE EXCEPTION 'FIXTURE_PARTICIPANT_MISMATCH';
  END IF;
  IF p_winner_id IS NULL OR p_winner_id NOT IN (p_player1_id, p_player2_id) THEN
    RAISE EXCEPTION 'INVALID_WINNER_ID';
  END IF;
  IF (p_score1 > p_score2 AND p_winner_id <> p_player1_id)
     OR (p_score2 > p_score1 AND p_winner_id <> p_player2_id) THEN
    RAISE EXCEPTION 'WINNER_SCORE_MISMATCH';
  END IF;

  IF v_fixture.status = 'completed' THEN
    IF NOT p_allow_correction THEN
      IF v_fixture.score1 = p_score1
         AND v_fixture.score2 = p_score2
         AND v_fixture.winner_id = p_winner_id
         AND v_fixture.highest_break1 = p_highest_break1
         AND v_fixture.highest_break2 = p_highest_break2 THEN
        RETURN jsonb_build_object(
          'ok', true,
          'idempotent', true,
          'tournamentId', p_tournament_id,
          'fixtureId', p_fixture_id
        );
      END IF;
      RAISE EXCEPTION 'FIXTURE_ALREADY_COMPLETED';
    END IF;

    IF p_actor_role <> 'ADMIN' THEN
      RAISE EXCEPTION 'ADMIN_REQUIRED_FOR_CORRECTION';
    END IF;
    IF length(trim(coalesce(p_correction_reason, ''))) = 0 THEN
      RAISE EXCEPTION 'CORRECTION_REASON_REQUIRED';
    END IF;
  END IF;

  IF p_completed_breaks IS NOT NULL AND jsonb_typeof(p_completed_breaks) = 'array' THEN
    FOR v_break IN SELECT * FROM jsonb_array_elements(p_completed_breaks)
    LOOP
      v_break_player_id := coalesce(v_break->>'playerId', '');
      v_break_score := coalesce((v_break->>'breakScore')::integer, 0);
      v_break_frame := coalesce((v_break->>'frameNumber')::integer, 1);
      IF v_break_player_id NOT IN (p_player1_id, p_player2_id) THEN
        RAISE EXCEPTION 'BREAK_PLAYER_MISMATCH';
      END IF;
      IF v_break_score <= 0 OR v_break_score > 155 THEN
        RAISE EXCEPTION 'INVALID_BREAK_SCORE';
      END IF;
      IF v_break_frame < 1 THEN
        RAISE EXCEPTION 'INVALID_BREAK_FRAME';
      END IF;
    END LOOP;
  END IF;

  v_prev_snapshot := jsonb_build_object(
    'status', v_fixture.status,
    'score1', v_fixture.score1,
    'score2', v_fixture.score2,
    'winnerId', v_fixture.winner_id,
    'highestBreak1', v_fixture.highest_break1,
    'highestBreak2', v_fixture.highest_break2
  );

  UPDATE public.tournament_draw_fixtures
  SET
    status = 'completed',
    score1 = p_score1,
    score2 = p_score2,
    highest_break1 = p_highest_break1,
    highest_break2 = p_highest_break2,
    winner_id = p_winner_id,
    verified_by = coalesce(nullif(trim(p_actor_id), ''), p_actor_role),
    verified_at = now()
  WHERE id = p_fixture_id;

  INSERT INTO public.snooker_tournaments (id, name, status)
  VALUES (p_tournament_id, coalesce(nullif(trim(p_tournament_name), ''), p_tournament_id), 'live')
  ON CONFLICT (id) DO UPDATE
    SET name = EXCLUDED.name,
        updated_at = now();

  v_match_id := coalesce(nullif(trim(p_match_id), ''), p_fixture_id::text);

  INSERT INTO public.snooker_tournament_matches (
    id, tournament_id, table_key, player1_id, player1_name, player2_id, player2_name,
    player1_frames, player2_frames, player1_highest_break, player2_highest_break,
    status, referee_staff_id, updated_at
  )
  VALUES (
    v_match_id, p_tournament_id, coalesce(nullif(trim(p_table_key), ''), 't1'),
    p_player1_id, coalesce(nullif(trim(p_player1_name), ''), p_player1_id),
    p_player2_id, coalesce(nullif(trim(p_player2_name), ''), p_player2_id),
    p_score1, p_score2, p_highest_break1, p_highest_break2,
    'completed', coalesce(nullif(trim(p_actor_id), ''), p_actor_role), now()
  )
  ON CONFLICT (id) DO UPDATE
    SET player1_frames = EXCLUDED.player1_frames,
        player2_frames = EXCLUDED.player2_frames,
        player1_highest_break = EXCLUDED.player1_highest_break,
        player2_highest_break = EXCLUDED.player2_highest_break,
        status = 'completed',
        referee_staff_id = EXCLUDED.referee_staff_id,
        updated_at = now();

  DELETE FROM public.snooker_completed_breaks WHERE match_id = v_match_id;

  IF p_completed_breaks IS NOT NULL AND jsonb_typeof(p_completed_breaks) = 'array' THEN
    INSERT INTO public.snooker_completed_breaks (
      tournament_id, match_id, table_key, frame_number, player_id, player_name, break_score
    )
    SELECT
      p_tournament_id,
      v_match_id,
      coalesce(nullif(b->>'tableKey', ''), coalesce(nullif(trim(p_table_key), ''), 't1')),
      greatest(1, coalesce((b->>'frameNumber')::integer, 1)),
      b->>'playerId',
      coalesce(nullif(b->>'playerName', ''), 'Player'),
      (b->>'breakScore')::integer
    FROM jsonb_array_elements(p_completed_breaks) AS b
    WHERE coalesce((b->>'breakScore')::integer, 0) > 0;
  END IF;

  INSERT INTO public.tournament_draw_audit_log (
    draw_session_id, tournament_id, actor_role, action, reason, details
  )
  VALUES (
    v_fixture.draw_session_id,
    p_tournament_id,
    coalesce(nullif(trim(p_actor_role), ''), 'STAFF'),
    CASE WHEN p_allow_correction THEN 'FIXTURE_RESULT_CORRECTED' ELSE 'FIXTURE_COMPLETED' END,
    p_correction_reason,
    jsonb_build_object(
      'fixtureId', p_fixture_id,
      'matchId', v_match_id,
      'previous', v_prev_snapshot,
      'next', jsonb_build_object(
        'score1', p_score1,
        'score2', p_score2,
        'winnerId', p_winner_id,
        'highestBreak1', p_highest_break1,
        'highestBreak2', p_highest_break2
      ),
      'actorId', p_actor_id
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'tournamentId', p_tournament_id,
    'fixtureId', p_fixture_id,
    'matchId', v_match_id,
    'saved', true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.qclub_create_draw_session(
  p_tournament_id text,
  p_status text,
  p_draw_mode text,
  p_config jsonb,
  p_participant_snapshot jsonb,
  p_commitment_hash text,
  p_revealed_secret text,
  p_draw_order jsonb,
  p_groups jsonb,
  p_fixtures jsonb,
  p_initiated_by text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session_id uuid;
  v_next_version integer;
  v_group record;
  v_group_map jsonb := '{}'::jsonb;
BEGIN
  IF coalesce(trim(p_tournament_id), '') = '' THEN
    RAISE EXCEPTION 'TOURNAMENT_ID_REQUIRED';
  END IF;

  -- Serialize draw creation per tournament
  PERFORM pg_advisory_xact_lock(hashtext(p_tournament_id));

  IF EXISTS (
    SELECT 1 FROM public.tournament_draw_sessions
    WHERE tournament_id = p_tournament_id
      AND status IN ('committed', 'drawn', 'locked')
  ) THEN
    RAISE EXCEPTION 'ACTIVE_DRAW_ALREADY_EXISTS';
  END IF;

  SELECT coalesce(max(version), 0) + 1
    INTO v_next_version
  FROM public.tournament_draw_sessions
  WHERE tournament_id = p_tournament_id;

  INSERT INTO public.tournament_draw_sessions (
    tournament_id, version, status, draw_mode, config, participant_snapshot,
    commitment_hash, revealed_secret, draw_order, initiated_by
  )
  VALUES (
    p_tournament_id, v_next_version, coalesce(p_status, 'drawn'), p_draw_mode,
    coalesce(p_config, '{}'::jsonb), coalesce(p_participant_snapshot, '[]'::jsonb),
    p_commitment_hash, p_revealed_secret, coalesce(p_draw_order, '[]'::jsonb),
    coalesce(nullif(trim(p_initiated_by), ''), 'ADMIN')
  )
  RETURNING id INTO v_session_id;

  FOR v_group IN
    SELECT
      g->>'name' AS group_name,
      coalesce((g->>'capacity')::integer, 0) AS target_capacity,
      coalesce((g->>'sortOrder')::integer, 0) AS sort_order
    FROM jsonb_array_elements(coalesce(p_groups, '[]'::jsonb)) AS g
  LOOP
    DECLARE
      v_gid uuid;
    BEGIN
      INSERT INTO public.tournament_draw_groups (
        draw_session_id, group_name, target_capacity, sort_order
      )
      VALUES (v_session_id, v_group.group_name, v_group.target_capacity, v_group.sort_order)
      RETURNING id INTO v_gid;

      v_group_map := v_group_map || jsonb_build_object(v_group.group_name, v_gid::text);
    END;
  END LOOP;

  INSERT INTO public.tournament_draw_allocations (
    draw_session_id, group_id, player_id, player_name, photo_url,
    club_region, seed_rank, draw_position, slot_index
  )
  SELECT
    v_session_id,
    (v_group_map->>(a->>'groupName'))::uuid,
    a->>'playerId',
    a->>'playerName',
    nullif(a->>'photoUrl', ''),
    nullif(a->>'clubRegion', ''),
    NULLIF(a->>'seedRank', '')::integer,
    (a->>'drawPosition')::integer,
    (a->>'slotIndex')::integer
  FROM jsonb_array_elements(coalesce(p_draw_order, '[]'::jsonb)) AS a;

  INSERT INTO public.tournament_draw_fixtures (
    draw_session_id, group_id, stage, round_number, match_number,
    player1_id, player2_id, table_number, is_bye, status, winner_id
  )
  SELECT
    v_session_id,
    NULLIF(v_group_map->>(f->>'groupName'), '')::uuid,
    f->>'stage',
    (f->>'roundNumber')::integer,
    (f->>'matchNumber')::integer,
    nullif(f->>'player1Id', ''),
    nullif(f->>'player2Id', ''),
    nullif(f->>'tableNumber', ''),
    coalesce((f->>'isBye')::boolean, false),
    coalesce(nullif(f->>'status', ''), 'scheduled'),
    nullif(f->>'winnerId', '')
  FROM jsonb_array_elements(coalesce(p_fixtures, '[]'::jsonb)) AS f;

  INSERT INTO public.tournament_draw_audit_log (
    draw_session_id, tournament_id, actor_role, action, details
  )
  VALUES (
    v_session_id,
    p_tournament_id,
    coalesce(nullif(trim(p_initiated_by), ''), 'ADMIN'),
    'DRAW_COMMITTED_AND_EXECUTED',
    jsonb_build_object('version', v_next_version, 'commitmentHash', p_commitment_hash)
  );

  RETURN v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.qclub_cancel_and_redraw(
  p_tournament_id text,
  p_reason text,
  p_actor_role text,
  p_status text,
  p_draw_mode text,
  p_config jsonb,
  p_participant_snapshot jsonb,
  p_commitment_hash text,
  p_revealed_secret text,
  p_draw_order jsonb,
  p_groups jsonb,
  p_fixtures jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active_id uuid;
  v_active_version integer;
BEGIN
  IF length(trim(coalesce(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'REDRAW_REASON_REQUIRED';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_tournament_id));

  SELECT id, version
    INTO v_active_id, v_active_version
  FROM public.tournament_draw_sessions
  WHERE tournament_id = p_tournament_id
    AND status IN ('committed', 'drawn', 'locked')
  LIMIT 1
  FOR UPDATE;

  IF v_active_id IS NOT NULL THEN
    UPDATE public.tournament_draw_sessions
    SET
      status = 'cancelled',
      cancelled_reason = trim(p_reason),
      cancelled_by = coalesce(nullif(trim(p_actor_role), ''), 'ADMIN'),
      cancelled_at = now(),
      updated_at = now()
    WHERE id = v_active_id;

    INSERT INTO public.tournament_draw_audit_log (
      draw_session_id, tournament_id, actor_role, action, reason, details
    )
    VALUES (
      v_active_id,
      p_tournament_id,
      coalesce(nullif(trim(p_actor_role), ''), 'ADMIN'),
      'DRAW_CANCELLED_FOR_REDRAW',
      trim(p_reason),
      jsonb_build_object('previousVersion', v_active_version)
    );
  END IF;

  RETURN public.qclub_create_draw_session(
    p_tournament_id,
    p_status,
    p_draw_mode,
    p_config,
    p_participant_snapshot,
    p_commitment_hash,
    p_revealed_secret,
    p_draw_order,
    p_groups,
    p_fixtures,
    p_actor_role
  );
END;
$$;

REVOKE ALL ON FUNCTION public.qclub_complete_tournament_fixture(text,text,uuid,text,text,text,text,text,text,integer,integer,integer,integer,text,jsonb,text,text,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_complete_tournament_fixture(text,text,uuid,text,text,text,text,text,text,integer,integer,integer,integer,text,jsonb,text,text,boolean,text) TO service_role;

REVOKE ALL ON FUNCTION public.qclub_create_draw_session(text,text,text,jsonb,jsonb,text,text,jsonb,jsonb,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_create_draw_session(text,text,text,jsonb,jsonb,text,text,jsonb,jsonb,jsonb,text) TO service_role;

REVOKE ALL ON FUNCTION public.qclub_cancel_and_redraw(text,text,text,text,text,jsonb,jsonb,text,text,jsonb,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_cancel_and_redraw(text,text,text,text,text,jsonb,jsonb,text,text,jsonb,jsonb,jsonb) TO service_role;

COMMIT;
