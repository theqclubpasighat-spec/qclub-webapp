import { randomBytes } from "node:crypto";
import {
  computeDrawCommitment,
  executeCryptographicDraw,
  normalizeParticipants,
  verifyDrawResult,
} from "../../lib/tournament-draw-engine.js";

/**
 * Server-side Draw of Lots orchestration service.
 * Enforces ADMIN authorization, immutable history, commitment-before-reveal,
 * and redraw audit trails.
 */
export function createDrawService({ store, generateSecret = () => randomBytes(32).toString("hex") }) {
  function requireAdmin(actor) {
    if (!actor || actor.role !== "ADMIN") {
      const err = new Error("ADMIN_REQUIRED");
      err.statusCode = 403;
      throw err;
    }
  }

  async function commitAndExecuteDraw({ actor, tournamentId, participants, config }) {
    requireAdmin(actor);
    if (!tournamentId) throw new Error("TOURNAMENT_ID_REQUIRED");

    const existingActive = await store.getActiveSession(tournamentId);
    if (existingActive) {
      const err = new Error("ACTIVE_DRAW_ALREADY_EXISTS");
      err.statusCode = 409;
      throw err;
    }

    const secretHex = generateSecret();
    const normalized = normalizeParticipants(participants);
    const { commitmentHash } = computeDrawCommitment({
      secretHex,
      participantSnapshot: normalized,
      config,
    });

    const result = executeCryptographicDraw({
      tournamentId,
      secretHex,
      participants: normalized,
      config,
    });

    const nextVersion = (await store.getLatestVersion(tournamentId)) + 1;
    const session = await store.createSession({
      tournamentId,
      version: nextVersion,
      status: "drawn",
      drawMode: result.drawMode,
      config,
      participantSnapshot: result.participantSnapshot,
      commitmentHash,
      revealedSecret: secretHex,
      drawOrder: result.drawOrder,
      groups: result.groups,
      fixtures: result.fixtures,
      initiatedBy: actor.role,
    });

    if (!session?.auditedByRpc) {
      await store.appendAudit({
        tournamentId,
        drawSessionId: session.id,
        actorRole: actor.role,
        action: "DRAW_COMMITTED_AND_EXECUTED",
        details: { version: nextVersion, commitmentHash },
      });
    }

    return session;
  }

  async function lockDraw({ actor, tournamentId }) {
    requireAdmin(actor);
    const session = await store.getActiveSession(tournamentId);
    if (!session) throw new Error("NO_ACTIVE_DRAW");
    if (session.status === "locked") return session;

    const locked = await store.lockSession(session.id);
    await store.appendAudit({
      tournamentId,
      drawSessionId: session.id,
      actorRole: actor.role,
      action: "DRAW_LOCKED",
      details: { version: session.version },
    });
    return locked;
  }

  async function cancelAndRedraw({ actor, tournamentId, reason, participants, config }) {
    requireAdmin(actor);
    const cleanReason = String(reason || "").trim();
    if (!cleanReason) {
      const err = new Error("REDRAW_REASON_REQUIRED");
      err.statusCode = 400;
      throw err;
    }

    const active = await store.getActiveSession(tournamentId);
    if (typeof store.cancelAndRedrawSession === "function") {
      const secretHex = generateSecret();
      const normalized = normalizeParticipants(participants);
      const { commitmentHash } = computeDrawCommitment({
        secretHex,
        participantSnapshot: normalized,
        config,
      });
      const result = executeCryptographicDraw({
        tournamentId,
        secretHex,
        participants: normalized,
        config,
      });
      return store.cancelAndRedrawSession({
        tournamentId,
        reason: cleanReason,
        actorRole: actor.role,
        sessionData: {
          tournamentId,
          status: "drawn",
          drawMode: result.drawMode,
          config,
          participantSnapshot: result.participantSnapshot,
          commitmentHash,
          revealedSecret: secretHex,
          drawOrder: result.drawOrder,
          groups: result.groups,
          fixtures: result.fixtures,
          initiatedBy: actor.role,
        },
      });
    }

    if (active) {
      await store.cancelSession(active.id, {
        reason: cleanReason,
        cancelledBy: actor.role,
      });
      await store.appendAudit({
        tournamentId,
        drawSessionId: active.id,
        actorRole: actor.role,
        action: "DRAW_CANCELLED_FOR_REDRAW",
        reason: cleanReason,
        details: { previousVersion: active.version },
      });
    }

    return commitAndExecuteDraw({ actor, tournamentId, participants, config });
  }

  function verifySession(session) {
    return verifyDrawResult({
      tournamentId: session.tournamentId,
      secretHex: session.revealedSecret,
      commitmentHash: session.commitmentHash,
      participantSnapshot: session.participantSnapshot,
      config: session.config,
      drawOrder: session.drawOrder,
      groups: session.groups || null,
      fixtures: session.fixtures || null,
    });
  }

  return {
    commitAndExecuteDraw,
    lockDraw,
    cancelAndRedraw,
    verifySession,
  };
}
