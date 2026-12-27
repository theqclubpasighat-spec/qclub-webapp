-- ============================================================================
-- Q CLUB TOURNAMENT DRAW SESSION V2 — PERSIST BEST-OF & PROGRESSION LINKS
-- Target: Supabase PostgreSQL (public schema)
-- Safety: Forward, backward-compatible migration. Does NOT edit prior
-- migrations or drop/delete any historical data.
-- Requires explicit owner approval before applying to production.
-- ============================================================================

BEGIN;

ALTER TABLE public.tournament_draw_fixtures
  DROP CONSTRAINT IF EXISTS tournament_draw_fixtures_stage_check;
ALTER TABLE public.tournament_draw_fixtures
  ADD CONSTRAINT tournament_draw_fixtures_stage_check
  CHECK (stage IN (
    'group', 'round_robin', 'preliminary', 'round_of_32', 'round_of_16',
    'quarterfinal', 'semifinal', 'final', 'third_place', 'knockout'
  ));

ALTER TABLE public.tournament_draw_fixtures
  DROP CONSTRAINT IF EXISTS tournament_draw_fixtures_status_check;
ALTER TABLE public.tournament_draw_fixtures
  ADD CONSTRAINT tournament_draw_fixtures_status_check
  CHECK (status IN ('scheduled', 'in_progress', 'live', 'completed', 'void', 'abandoned'));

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
    player1_id, player2_id, table_number, is_bye, status, winner_id,
    best_of_frames, feeds_into_round, feeds_into_match, feeds_into_slot, completion_type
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
    nullif(f->>'winnerId', ''),
    CASE
      WHEN NULLIF(f->>'bestOfFrames', '')::integer IN (1, 3, 5, 7, 9)
        THEN NULLIF(f->>'bestOfFrames', '')::integer
      ELSE 3
    END,
    NULLIF(f->>'feedsIntoRound', '')::integer,
    NULLIF(f->>'feedsIntoMatch', '')::integer,
    NULLIF(f->>'feedsIntoSlot', '')::integer,
    coalesce(nullif(f->>'completionType', ''), 'normal')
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

REVOKE ALL ON FUNCTION public.qclub_create_draw_session(
  text, text, text, jsonb, jsonb, text, text, jsonb, jsonb, jsonb, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_create_draw_session(
  text, text, text, jsonb, jsonb, text, text, jsonb, jsonb, jsonb, text
) TO service_role;

COMMIT;
