-- ============================================================================
-- Q CLUB TOURNAMENT CONSOLIDATION & HARDENING (STAGE 4)
-- Target: Supabase PostgreSQL (public schema)
-- Additive & Reversible: Does NOT drop tables or delete historical records.
-- ============================================================================

BEGIN;

ALTER TABLE public.tournament_draw_fixtures
  ADD COLUMN IF NOT EXISTS claimed_table text,
  ADD COLUMN IF NOT EXISTS claimed_by text,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS claim_revision integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.qclub_claim_tournament_fixture(
  p_tournament_id text,
  p_fixture_id uuid,
  p_table_key text,
  p_actor_id text DEFAULT 'staff',
  p_actor_role text DEFAULT 'STAFF',
  p_force_reassign boolean DEFAULT false,
  p_reassign_reason text DEFAULT NULL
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
  v_table_upper text := upper(coalesce(nullif(trim(p_table_key), ''), 'T1'));
BEGIN
  IF v_table_upper NOT IN ('T1', 'T2') THEN
    RAISE EXCEPTION 'INVALID_TABLE_KEY';
  END IF;

  SELECT f.* INTO v_fixture
  FROM public.tournament_draw_fixtures f
  WHERE f.id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIXTURE_NOT_FOUND';
  END IF;

  SELECT s.tournament_id, s.status INTO v_session_tournament_id, v_session_status
  FROM public.tournament_draw_sessions s
  WHERE s.id = v_fixture.draw_session_id;

  IF NOT FOUND OR v_session_tournament_id <> p_tournament_id THEN
    RAISE EXCEPTION 'FIXTURE_TOURNAMENT_MISMATCH';
  END IF;
  IF v_session_status NOT IN ('committed', 'drawn', 'locked') THEN
    RAISE EXCEPTION 'DRAW_SESSION_NOT_ACTIVE';
  END IF;
  IF v_fixture.is_bye THEN
    RAISE EXCEPTION 'CANNOT_CLAIM_BYE_FIXTURE';
  END IF;
  IF v_fixture.status = 'completed' THEN
    RAISE EXCEPTION 'FIXTURE_ALREADY_COMPLETED';
  END IF;

  IF v_fixture.claimed_table IS NOT NULL AND upper(v_fixture.claimed_table) <> v_table_upper THEN
    IF NOT p_force_reassign THEN
      RAISE EXCEPTION 'FIXTURE_CLAIMED_BY_OTHER_TABLE';
    END IF;
    IF p_actor_role <> 'ADMIN' THEN
      RAISE EXCEPTION 'ADMIN_REQUIRED_FOR_REASSIGNMENT';
    END IF;
    IF length(trim(coalesce(p_reassign_reason, ''))) = 0 THEN
      RAISE EXCEPTION 'REASSIGN_REASON_REQUIRED';
    END IF;
  END IF;

  IF v_fixture.table_number IS NOT NULL AND upper(v_fixture.table_number) <> v_table_upper THEN
    IF NOT p_force_reassign THEN
      RAISE EXCEPTION 'FIXTURE_TABLE_MISMATCH';
    END IF;
    IF p_actor_role <> 'ADMIN' THEN
      RAISE EXCEPTION 'ADMIN_REQUIRED_FOR_REASSIGNMENT';
    END IF;
    IF length(trim(coalesce(p_reassign_reason, ''))) = 0 THEN
      RAISE EXCEPTION 'REASSIGN_REASON_REQUIRED';
    END IF;
  END IF;

  UPDATE public.tournament_draw_fixtures
  SET
    table_number = v_table_upper,
    claimed_table = v_table_upper,
    claimed_by = coalesce(nullif(trim(p_actor_id), ''), p_actor_role),
    claimed_at = now(),
    claim_revision = claim_revision + 1,
    status = 'in_progress'
  WHERE id = p_fixture_id;

  INSERT INTO public.tournament_draw_audit_log (
    tournament_id, draw_session_id, actor_role, action, reason, details
  )
  VALUES (
    p_tournament_id,
    v_fixture.draw_session_id,
    coalesce(nullif(trim(p_actor_role), ''), 'STAFF'),
    CASE WHEN p_force_reassign THEN 'FIXTURE_REASSIGNED' ELSE 'FIXTURE_CLAIMED' END,
    nullif(trim(coalesce(p_reassign_reason, '')), ''),
    jsonb_build_object(
      'fixtureId', p_fixture_id,
      'previousTable', v_fixture.table_number,
      'previousClaimedTable', v_fixture.claimed_table,
      'tableKey', v_table_upper,
      'actorId', p_actor_id
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'fixtureId', p_fixture_id,
    'tableNumber', v_table_upper,
    'claimRevision', v_fixture.claim_revision + 1
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.qclub_release_tournament_fixture(
  p_tournament_id text,
  p_fixture_id uuid,
  p_table_key text,
  p_actor_id text DEFAULT 'staff',
  p_actor_role text DEFAULT 'STAFF',
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fixture public.tournament_draw_fixtures%ROWTYPE;
  v_table_upper text := upper(coalesce(nullif(trim(p_table_key), ''), 'T1'));
BEGIN
  SELECT f.* INTO v_fixture
  FROM public.tournament_draw_fixtures f
  WHERE f.id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FIXTURE_NOT_FOUND';
  END IF;
  IF v_fixture.status = 'completed' THEN
    RAISE EXCEPTION 'FIXTURE_ALREADY_COMPLETED';
  END IF;
  IF v_fixture.claimed_table IS NOT NULL AND upper(v_fixture.claimed_table) <> v_table_upper AND p_actor_role <> 'ADMIN' THEN
    RAISE EXCEPTION 'FIXTURE_CLAIMED_BY_OTHER_TABLE';
  END IF;

  UPDATE public.tournament_draw_fixtures
  SET
    claimed_table = NULL,
    claimed_by = NULL,
    claimed_at = NULL,
    claim_revision = claim_revision + 1,
    status = 'scheduled'
  WHERE id = p_fixture_id;

  INSERT INTO public.tournament_draw_audit_log (
    tournament_id, draw_session_id, actor_role, action, reason, details
  )
  VALUES (
    p_tournament_id,
    v_fixture.draw_session_id,
    coalesce(nullif(trim(p_actor_role), ''), 'STAFF'),
    'FIXTURE_RELEASED',
    nullif(trim(coalesce(p_reason, '')), ''),
    jsonb_build_object('fixtureId', p_fixture_id, 'tableKey', v_table_upper, 'actorId', p_actor_id)
  );

  RETURN jsonb_build_object('ok', true, 'fixtureId', p_fixture_id, 'released', true);
END;
$$;

REVOKE ALL ON FUNCTION public.qclub_claim_tournament_fixture(text,uuid,text,text,text,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_claim_tournament_fixture(text,uuid,text,text,text,boolean,text) TO service_role;

REVOKE ALL ON FUNCTION public.qclub_release_tournament_fixture(text,uuid,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.qclub_release_tournament_fixture(text,uuid,text,text,text,text) TO service_role;

COMMIT;
