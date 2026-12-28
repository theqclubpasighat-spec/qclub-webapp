import React, { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  SNOOKER_FINAL_ORDER,
  applySnookerScoringAction,
  createInitialSnookerMatchState,
  getSnookerRemainingPoints,
} from "../lib/tournament-draw-helpers";

function PlayerAvatar({ name, photoUrl, size = 32 }) {
  const initials = String(name || "P")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || "")
    .join("")
    .toUpperCase();
  return photoUrl ? (
    <img
      src={photoUrl}
      alt={name}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        objectFit: "cover",
        objectPosition: "center 18%",
        border: "2px solid #d9b44a",
        flexShrink: 0,
      }}
    />
  ) : (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: "#163826",
        border: "1px solid #d9b44a",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.max(10, Math.floor(size * 0.36)),
        fontWeight: 900,
        color: "#f2d16b",
        flexShrink: 0,
      }}
    >
      {initials || "P"}
    </span>
  );
}

const BALL_BUTTONS = [
  { key: "red", label: "Red +1", pts: 1, bg: "#b91c1c", fg: "#fff" },
  { key: "yellow", label: "Yellow +2", pts: 2, bg: "#eab308", fg: "#111" },
  { key: "green", label: "Green +3", pts: 3, bg: "#15803d", fg: "#fff" },
  { key: "brown", label: "Brown +4", pts: 4, bg: "#78350f", fg: "#fff" },
  { key: "blue", label: "Blue +5", pts: 5, bg: "#1d4ed8", fg: "#fff" },
  { key: "pink", label: "Pink +6", pts: 6, bg: "#ec4899", fg: "#fff" },
  { key: "black", label: "Black +7", pts: 7, bg: "#111827", fg: "#fff" },
];

export function SnookerMatchScorerPage({ tableKey = "t1", data, admin = false, staffAdmin = false }) {
  const key = String(tableKey).toLowerCase();
  const tournaments = data?.tournaments || [];
  const [selectedTournamentId, setSelectedTournamentId] = useState(tournaments[0]?.id || "");
  const [drawnFixtures, setDrawnFixtures] = useState([]);
  const [playerNameMap, setPlayerNameMap] = useState({});
  const [selectedFixtureId, setSelectedFixtureId] = useState("");
  const [match, setMatch] = useState(() =>
    createInitialSnookerMatchState({
      tableKey: key,
      tournamentId: tournaments[0]?.id || null,
    })
  );
  const [revision, setRevision] = useState(0);
  const [statusMsg, setStatusMsg] = useState("");
  const [conflictMsg, setConflictMsg] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [tiePrompt, setTiePrompt] = useState(false);
  const [reconcileState, setReconcileState] = useState("idle"); // idle | pending | in_flight | confirmed | failed | retry_scheduled
  const [reconcileAttempts, setReconcileAttempts] = useState(0);
  const savingFixtureRef = useRef(false);
  const confirmedFixtureIdsRef = useRef(new Set());
  const retryTimerRef = useRef(null);

  async function loadLatest() {
    try {
      const res = await fetch(`/api/snooker/v1/match-live/${encodeURIComponent(key)}`, { cache: "no-store" });
      const payload = await res.json();
      if (payload?.ok) {
        if (payload.snapshot) {
          setMatch(payload.snapshot);
          const fid = payload.snapshot.fixtureId || payload.snapshot.matchId || "";
          if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(fid))) {
            setSelectedFixtureId(String(fid));
          }
        }
        setRevision(Number(payload.revision || 0));
        setConflictMsg("");
      }
    } catch {
      setStatusMsg("Offline — reconnecting...");
    }
  }

  async function loadDrawFixtures(tid) {
    if (!tid) return;
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(tid)}`, { cache: "no-store" });
      const payload = await res.json();
      if (payload?.ok && payload.session) {
        const nameMap = {};
        for (const p of payload.session.participantSnapshot || []) {
          nameMap[p.id] = p.name;
        }
        setPlayerNameMap(nameMap);
        setDrawnFixtures((payload.session.fixtures || []).filter((f) => !f.isBye && f.player1Id && f.player2Id));
      } else {
        setDrawnFixtures([]);
      }
    } catch {
      // Non-fatal
    }
  }

  useEffect(() => {
    loadLatest();
  }, [key]);

  useEffect(() => {
    if (selectedTournamentId) loadDrawFixtures(selectedTournamentId);
  }, [selectedTournamentId]);

  // Durable reconciliation state machine: only marks confirmed on server OK;
  // schedules bounded exponential retries on failure instead of suppressing permanently.
  useEffect(() => {
    if (match?.status !== "completed" || match?.isAdminCorrection) return;
    const fid = match.fixtureId || match.matchId || selectedFixtureId || "";
    if (!fid) return;
    const fix = drawnFixtures.find((f) => f.id === fid);
    if (!fix || fix.status === "completed") {
      if (fix?.status === "completed") {
        confirmedFixtureIdsRef.current.add(fid);
        setReconcileState("confirmed");
      }
      return;
    }
    if (confirmedFixtureIdsRef.current.has(fid) || savingFixtureRef.current) return;
    if (reconcileAttempts >= 3) {
      setReconcileState("failed");
      return;
    }
    setReconcileState("pending");
    setStatusMsg("Reconciling completed match with Tournament Standings...");
    saveCompletedMatchToStandings(match);
    return () => {
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    };
  }, [match?.status, match?.fixtureId, match?.matchId, match?.isAdminCorrection, selectedFixtureId, drawnFixtures, revision, reconcileAttempts]);

  useEffect(() => {
    const onOnline = () => {
      setReconcileAttempts(0);
      loadLatest();
      if (selectedTournamentId) loadDrawFixtures(selectedTournamentId);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [selectedTournamentId]);

  async function publishNext(nextSnapshot) {
    setMatch(nextSnapshot);
    setConflictMsg("");
    let token = "";
    try {
      token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    } catch {}
    try {
      const res = await fetch(`/api/snooker/v1/match-live/${encodeURIComponent(key)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({
          expected_revision: revision,
          snapshot: { ...nextSnapshot, tableKey: key },
        }),
      });
      const payload = await res.json();
      if (res.status === 409) {
        setConflictMsg("Score changed on another device! Reloaded latest server state.");
        if (payload.snapshot) setMatch(payload.snapshot);
        setRevision(Number(payload.revision || 0));
        return;
      }
      if (!res.ok || !payload.ok) {
        setStatusMsg(payload.error || "Save failed");
        return;
      }
      setRevision(Number(payload.revision || revision + 1));
      setStatusMsg(`Saved rev #${payload.revision}`);
      if (nextSnapshot?.lastEvent) {
        fetch("/api/snooker/v1/commentary/process-event", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: "Bearer " + token } : {}),
          },
          body: JSON.stringify({
            tableKey: key,
            event: nextSnapshot.lastEvent,
            snapshot: { ...nextSnapshot, tableKey: key },
          }),
        }).catch(() => {});
      }
    } catch {
      setStatusMsg("Network error saving score");
    }
  }

  async function saveCompletedMatchToStandings(matchOverride = null) {
    const targetMatch = matchOverride || match;
    const tid = targetMatch.tournamentId || selectedTournamentId;
    if (!tid) return setStatusMsg("Select a tournament first.");
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const resolvedFixtureId =
      (uuidRe.test(String(selectedFixtureId || "")) && selectedFixtureId) ||
      (uuidRe.test(String(targetMatch.fixtureId || "")) && targetMatch.fixtureId) ||
      (uuidRe.test(String(targetMatch.matchId || "")) && targetMatch.matchId) ||
      "";
    if (!resolvedFixtureId) {
      return setStatusMsg("Select a drawn fixture from the dropdown first before saving to Tournament Standings.");
    }
    if (savingFixtureRef.current) return;
    savingFixtureRef.current = true;
    setReconcileState("in_flight");
    let token = "";
    try {
      token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    } catch {}
    const f1 = Number(targetMatch.player1?.frames || 0);
    const f2 = Number(targetMatch.player2?.frames || 0);
    const winnerId =
      targetMatch.winnerId ||
      (f1 > f2 ? targetMatch.player1.id : f2 > f1 ? targetMatch.player2.id : null);
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(tid)}/complete-fixture`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({
          fixtureId: resolvedFixtureId,
          matchId: targetMatch.matchId || resolvedFixtureId,
          tableKey: key,
          bestOfFrames: Number(targetMatch.bestOfFrames || 3),
          player1Id: targetMatch.player1.id,
          player1Name: targetMatch.player1.name,
          player2Id: targetMatch.player2.id,
          player2Name: targetMatch.player2.name,
          score1: f1,
          score2: f2,
          highestBreak1: Number(targetMatch.player1?.highestBreak || 0),
          highestBreak2: Number(targetMatch.player2?.highestBreak || 0),
          winnerId,
          completedBreaks: targetMatch.completedBreaks || [],
          completionType: targetMatch.completionType || "normal",
          actualFramesPlayed:
            targetMatch.completionType === "walkover"
              ? 0
              : Array.isArray(targetMatch.frameHistory)
                ? targetMatch.frameHistory.length
                : 0,
          frameHistory: targetMatch.frameHistory || [],
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || "Failed to save result");
      confirmedFixtureIdsRef.current.add(resolvedFixtureId);
      setReconcileState("confirmed");
      setReconcileAttempts(0);
      setStatusMsg("Match result & breaks saved to Group Standings & TV!");
      loadDrawFixtures(tid);
    } catch (err) {
      setStatusMsg("Sync error: " + String(err.message || err));
      setReconcileState((prev) => (prev === "confirmed" ? prev : "retry_scheduled"));
      setReconcileAttempts((n) => {
        const nextAttempts = n + 1;
        if (nextAttempts < 3) {
          retryTimerRef.current = window.setTimeout(() => {
            saveCompletedMatchToStandings(targetMatch);
          }, 2500 * nextAttempts);
        } else {
          setReconcileState("failed");
        }
        return nextAttempts;
      });
    } finally {
      savingFixtureRef.current = false;
    }
  }

  if (!admin && !staffAdmin) {
    return (
      <main style={{ minHeight: "100vh", background: "#07120c", color: "#fff", padding: 32 }}>
        <h1>Referee / Staff Authorization Required</h1>
        <p>Please sign in via Staff / Admin Console to operate the table {key.toUpperCase()} scorer.</p>
      </main>
    );
  }

  function dispatchAction(action) {
    const frameNumber = Number(match.currentFrame || 1);
    const frameKey = `${match.matchId || "match"}:frame:${frameNumber}`;
    const operationId = `op_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const next = applySnookerScoringAction(match, {
      ...action,
      matchId: action?.matchId || match.matchId,
      tableKey: action?.tableKey || key,
      frameNumber: action?.frameNumber ?? frameNumber,
      frameKey: action?.frameKey ?? frameKey,
      operationId: action?.operationId || operationId,
      actor: admin ? "admin" : "staff",
    });
    publishNext(next);
    if (match.status !== "completed" && next.status === "completed") {
      setReconcileAttempts(0);
      saveCompletedMatchToStandings(next);
    }
  }

  return (
    <main style={{ minHeight: "100vh", background: "#07120c", color: "#f7fbf8", padding: 20, fontFamily: "Inter, system-ui, sans-serif" }}>
      <div style={{ maxWidth: 1080, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #294735", paddingBottom: 12, flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ color: "#d9b44a", fontWeight: 800 }}>SNOOKER SCORER • TABLE {key.toUpperCase()}</div>
            <h1 style={{ margin: 0 }}>Frame {match.currentFrame} (Best of {match.bestOfFrames})</h1>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <a className="btn secondary" href={`/snooker/${key}/display`} target="_blank" rel="noopener noreferrer">📺 Table TV</a>
            <div style={{ textAlign: "right" }}>
              <div>Revision #{revision}</div>
              <div style={{ color: "#7df0ad", fontSize: 13 }}>{statusMsg}</div>
            </div>
          </div>
        </header>

        <section style={{ marginTop: 14, padding: 14, borderRadius: 12, border: "1px solid #294735", background: "#0a1d14", display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <select value={selectedTournamentId} onChange={(e) => setSelectedTournamentId(e.target.value)} style={{ padding: 8 }}>
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <select
            value={selectedFixtureId}
            onChange={async (e) => {
              const fid = e.target.value;
              const f = drawnFixtures.find((x) => x.id === fid);
              if (!f) {
                setSelectedFixtureId("");
                return;
              }
              let token = "";
              try {
                token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
              } catch {}
              try {
                const claimRes = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(selectedTournamentId)}/claim-fixture`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: "Bearer " + token } : {}),
                  },
                  body: JSON.stringify({ fixtureId: f.id, tableKey: key }),
                });
                const claimPayload = await claimRes.json();
                if (!claimRes.ok || !claimPayload.ok) {
                  setConflictMsg(claimPayload.error || `Cannot claim fixture on ${key.toUpperCase()}`);
                  return;
                }
              } catch {
                setConflictMsg("Network error claiming fixture");
                return;
              }
              setSelectedFixtureId(fid);
              const activeTourney = tournaments.find((t) => t.id === selectedTournamentId);
              const fresh = createInitialSnookerMatchState({
                matchId: f.id,
                tournamentId: selectedTournamentId,
                tableKey: key,
                bestOfFrames: Number(f.bestOfFrames || activeTourney?.roundBestOf?.[f.stage] || activeTourney?.bestOf || match.bestOfFrames || 3),
                redsTotal: Number(activeTourney?.reds || match.redsTotal || 15),
                player1: { id: f.player1Id, name: playerNameMap[f.player1Id] || f.player1Id },
                player2: { id: f.player2Id, name: playerNameMap[f.player2Id] || f.player2Id },
              });
              fresh.fixtureId = f.id;
              publishNext(fresh);
              loadDrawFixtures(selectedTournamentId);
            }}
            style={{ flex: "1 1 260px", padding: 8 }}
          >
            <option value="">-- Load Drawn Match onto Table {key.toUpperCase()} --</option>
            {drawnFixtures
              .filter((f) => {
                if (f.id === selectedFixtureId) return true;
                const tblOk = !f.tableNumber || String(f.tableNumber).toUpperCase() === key.toUpperCase();
                const claimOk = !f.claimedTable || String(f.claimedTable).toUpperCase() === key.toUpperCase();
                return tblOk && claimOk && f.status !== "completed";
              })
              .map((f) => (
              <option key={f.id} value={f.id}>
                [{f.tableNumber || key.toUpperCase()}] {f.groupName} • R{f.roundNumber} M{f.matchNumber}: {playerNameMap[f.player1Id] || f.player1Id} vs {playerNameMap[f.player2Id] || f.player2Id} ({f.status})
              </option>
            ))}
          </select>
          <select
            value={match.bestOfFrames}
            onChange={(e) => {
              const nextBest = Number(e.target.value) || 3;
              const needed = Math.ceil(nextBest / 2);
              const f1 = Number(match.player1?.frames || 0);
              const f2 = Number(match.player2?.frames || 0);
              const decided = f1 >= needed || f2 >= needed;
              publishNext({
                ...match,
                bestOfFrames: nextBest,
                status: decided ? "completed" : (match.status === "completed" ? "live" : match.status),
              });
            }}
            style={{ padding: 8 }}
          >
            <option value={1}>Best of 1</option>
            <option value={3}>Best of 3</option>
            <option value={5}>Best of 5</option>
            <option value={7}>Best of 7</option>
            <option value={9}>Best of 9</option>
          </select>
          <button className="btn primary" onClick={() => saveCompletedMatchToStandings()}>
            💾 Save Result to Standings
          </button>
        </section>

        {conflictMsg ? (
          <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "#7f1d1d", color: "#fff", fontWeight: 700 }}>
            {conflictMsg}
          </div>
        ) : null}

        <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 16 }}>
          {[1, 2].map((slot) => {
            const p = slot === 1 ? match.player1 : match.player2;
            const active = match.activePlayer === slot;
            return (
              <div
                key={slot}
                onClick={() => {
                  if (!active) dispatchAction({ type: "SELECT_PLAYER", playerSlot: slot });
                }}
                title={active ? "Currently at the table" : `Click to switch to ${p.name}`}
                style={{
                  padding: 18,
                  borderRadius: 14,
                  border: active ? "2px solid #d9b44a" : "1px solid #294735",
                  background: active ? "#123020" : "#0a1d14",
                  cursor: active ? "default" : "pointer",
                  transition: "border-color 120ms ease, background 120ms ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <input
                    value={p.name}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setMatch((m) => ({ ...m, [slot === 1 ? "player1" : "player2"]: { ...p, name: e.target.value } }))}
                    style={{ fontSize: 20, fontWeight: 800, background: "transparent", color: "#fff", border: "1px solid #355943", borderRadius: 8, padding: "4px 8px" }}
                  />
                  <span style={{ fontSize: 22, fontWeight: 900, color: "#d9b44a" }}>Frames: {p.frames}</span>
                </div>
                <div style={{ fontSize: 64, fontWeight: 950, margin: "10px 0" }}>{p.score}</div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, color: "#9fb3a6" }}>
                  <span>
                    Match High Break: <strong>{p.highestBreak}</strong> {active ? `• LIVE BREAK: ${match.currentBreak}` : ""}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 800, color: active ? "#fde68a" : "#64748b" }}>
                    {active ? "● AT TABLE" : "Click box to play"}
                  </span>
                </div>
              </div>
            );
          })}
        </section>

        <section style={{ marginTop: 16, padding: 16, borderRadius: 14, border: "1px solid #294735", background: "#0a1d14" }}>
          {(() => {
            const framesToWin = Math.ceil((Number(match.bestOfFrames) || 3) / 2);
            const f1 = Number(match.player1?.frames || 0);
            const f2 = Number(match.player2?.frames || 0);
            const matchDecided = match.status === "completed" || f1 >= framesToWin || f2 >= framesToWin;
            const matchWinnerName = f1 >= f2 ? match.player1?.name : match.player2?.name;
            const phase = match.phase || "RED";
            const redsRemaining = Number(match.redsRemaining ?? (match.redsTotal || 15));
            const finalIdx = Number(match.finalColourIndex ?? 0);
            const expectedFinal = SNOOKER_FINAL_ORDER[finalIdx] || "black";
            const remainingPts = getSnookerRemainingPoints(match);
            const ballOnText = matchDecided
              ? "MATCH COMPLETE"
              : match.freeBallActive
              ? "FREE BALL (Nominate any ball)"
              : phase === "FRAME_OVER"
              ? "ALL BALLS CLEARED — Complete Frame"
              : phase === "RED"
              ? `RED (${redsRemaining} left)`
              : phase === "COLOUR"
              ? "ANY COLOUR"
              : phase === "FINAL_COLOURS"
              ? `FINAL COLOUR: ${expectedFinal.toUpperCase()}`
              : "RE-SPOTTED BLACK";

            const isBallAllowed = (ballKey) => {
              if (matchDecided || phase === "FRAME_OVER") return false;
              if (match.freeBallActive) return true;
              if (phase === "RED") return ballKey === "red" && redsRemaining > 0;
              if (phase === "COLOUR") return ballKey !== "red";
              if (phase === "FINAL_COLOURS") return ballKey === expectedFinal;
              if (phase === "RESPOT_BLACK") return ballKey === "black";
              return true;
            };

            return (
              <>
                {matchDecided ? (
                  <div style={{ marginBottom: 14, padding: "12px 16px", borderRadius: 12, border: "2px solid #22c55e", background: "#052e16", color: "#dcfce7", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <div style={{ fontSize: 14, fontWeight: 800 }}>
                      🏆 <strong>MATCH COMPLETE:</strong> {matchWinnerName} wins {f1}–{f2} (Best of {match.bestOfFrames}). Scoring is locked.
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button className="btn primary" onClick={saveCompletedMatchToStandings}>
                        💾 Save Result to Standings
                      </button>
                      <button className="btn" onClick={() => dispatchAction({ type: "UNDO" })}>
                        ↩️ Undo Last Frame
                      </button>
                    </div>
                  </div>
                ) : null}
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12, paddingBottom: 10, borderBottom: "1px solid #1e3b2b" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                    <span style={{ padding: "4px 10px", borderRadius: 999, background: "#143d27", border: "1px solid #d9b44a", color: "#fde68a", fontSize: 12, fontWeight: 900 }}>
                      BALL ON: {ballOnText}
                    </span>
                    <span style={{ fontSize: 12, color: "#9fb3a6", fontWeight: 700 }}>
                      Reds Left: <strong style={{ color: "#fff" }}>{redsRemaining}</strong> • Max Remaining: <strong style={{ color: "#d9b44a" }}>{remainingPts} pts</strong>
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 12, color: "#9fb3a6" }}>Format:</span>
                    {[6, 10, 15].map((cnt) => (
                      <button
                        key={cnt}
                        className={`btn ${(match.redsTotal || 15) === cnt ? "primary" : ""}`}
                        style={{ padding: "4px 10px", fontSize: 12 }}
                        onClick={() => dispatchAction({ type: "SET_REDS_FORMAT", redsTotal: cnt })}
                      >
                        {cnt} Reds
                      </button>
                    ))}
                  </div>
                </div>

                {match.freeBallActive ? (
                  <div style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 10, border: "1px solid #38bdf8", background: "#082f49", color: "#e0f2fe", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      🎱 <strong>FREE BALL ACTIVE</strong> — Tap the value of the ball &ldquo;on&rdquo; (Red +1 if Reds remain, or {expectedFinal.toUpperCase()} on final colours).
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        className="btn primary"
                        onClick={() => dispatchAction({ type: "POT", ball: phase === "FINAL_COLOURS" ? expectedFinal : "red", isFreeBall: true })}
                      >
                        🎱 Pot Free Ball ({phase === "FINAL_COLOURS" ? expectedFinal.toUpperCase() : "+1"})
                      </button>
                      <button
                        className="btn"
                        onClick={() => dispatchAction({ type: "SET_FREE_BALL", active: false })}
                      >
                        Cancel Free Ball
                      </button>
                    </div>
                  </div>
                ) : null}

                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                  {BALL_BUTTONS.map((b) => {
                    const allowed = isBallAllowed(b.key);
                    return (
                      <button
                        key={b.key}
                        disabled={!allowed}
                        onClick={() => dispatchAction({ type: "POT", ball: b.key, points: b.pts })}
                        style={{
                          padding: "14px 18px",
                          borderRadius: 10,
                          border: allowed ? "2px solid #d9b44a" : "1px solid #333",
                          background: b.bg,
                          color: b.fg,
                          fontWeight: 900,
                          cursor: allowed ? "pointer" : "not-allowed",
                          opacity: allowed ? 1 : 0.25,
                          transition: "opacity 120ms ease",
                        }}
                      >
                        {b.label}
                      </button>
                    );
                  })}
                  {phase === "COLOUR" && redsRemaining > 0 && !match.freeBallActive && !matchDecided ? (
                    <button
                      className="btn"
                      style={{ padding: "10px 12px", fontSize: 12 }}
                      title="If 2 Reds were potted in the same shot, tap +1 Extra Red before potting the colour"
                      onClick={() => dispatchAction({ type: "POT", ball: "red", extraRed: true })}
                    >
                      +1 Extra Red (2 Reds in 1 shot)
                    </button>
                  ) : null}
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
                  <button className="btn" disabled={matchDecided} onClick={() => dispatchAction({ type: "END_VISIT" })}>🔄 End Visit / Switch Player</button>
                  {[4, 5, 6, 7].map((pen) => (
                    <button key={pen} className="btn" disabled={matchDecided} onClick={() => dispatchAction({ type: "FOUL", penalty: pen })}>
                      ⚠️ Foul +{pen}
                    </button>
                  ))}
                  {(phase === "RED" || (phase === "FINAL_COLOURS" && finalIdx < 5)) ? (
                    <button
                      className={`btn ${match.freeBallActive ? "primary" : ""}`}
                      disabled={matchDecided}
                      onClick={() => dispatchAction({ type: "TOGGLE_FREE_BALL" })}
                      title="Award Free Ball after a foul when snookered on all balls on"
                    >
                      🎱 Free Ball
                    </button>
                  ) : null}
                  {redsRemaining > 0 ? (
                    <button
                      className="btn"
                      disabled={matchDecided}
                      onClick={() => dispatchAction({ type: "RED_GONE" })}
                      title="Decrement Reds Remaining without scoring (e.g. Red potted on a foul or knocked off table)"
                    >
                      🔴 Red Gone (No Point)
                    </button>
                  ) : null}
                  <button className="btn" onClick={() => dispatchAction({ type: "UNDO" })}>↩️ Undo Last</button>
                  <button
                    className="btn"
                    disabled={matchDecided}
                    onClick={() => {
                      const s1 = Number(match.player1?.score || 0);
                      const s2 = Number(match.player2?.score || 0);
                      if (s1 === s2) {
                        setTiePrompt(true);
                        return;
                      }
                      setTiePrompt(false);
                      dispatchAction({ type: "COMPLETE_FRAME" });
                    }}
                  >
                    🏁 Complete Frame
                  </button>
                  <button
                    className="btn"
                    disabled={matchDecided}
                    onClick={() => {
                      if (!confirm(`Concede current frame for ${match.activePlayer === 1 ? match.player1.name : match.player2.name}?`)) return;
                      dispatchAction({ type: "CONCEDE_FRAME", playerSlot: match.activePlayer });
                    }}
                  >
                    🏳️ Concede Frame
                  </button>
                  <button
                    className="btn"
                    disabled={matchDecided}
                    onClick={() => {
                      const otherSlot = match.activePlayer === 1 ? 2 : 1;
                      const winnerName = otherSlot === 1 ? match.player1.name : match.player2.name;
                      if (!confirm(`Award match concession to ${winnerName}?`)) return;
                      dispatchAction({ type: "CONCEDE_MATCH", winnerSlot: otherSlot });
                    }}
                  >
                    🏆 Concede Match
                  </button>
                  <button
                    className="btn"
                    disabled={matchDecided}
                    onClick={() => {
                      const otherSlot = match.activePlayer === 1 ? 2 : 1;
                      const winnerName = otherSlot === 1 ? match.player1.name : match.player2.name;
                      if (!confirm(`Award Walkover to ${winnerName}?`)) return;
                      dispatchAction({ type: "WALKOVER", winnerSlot: otherSlot });
                    }}
                  >
                    🚶 Walkover
                  </button>
                  <button
                    className="btn"
                    disabled={matchDecided}
                    onClick={() =>
                      dispatchAction({ type: match.status === "paused" ? "RESUME_MATCH" : "PAUSE_MATCH" })
                    }
                  >
                    {match.status === "paused" ? "▶️ Resume" : "⏸️ Pause"}
                  </button>
                </div>
              </>
            );
          })()}

          {match.lastFoul ? (
            <div style={{ marginTop: 12, padding: "10px 14px", borderRadius: 10, border: "1px solid #d9b44a", background: "#1e2918", color: "#fef3c7", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ fontSize: 13 }}>
                ⚠️ <strong>Foul +{match.lastFoul.penalty}</strong> awarded to{" "}
                <strong>{match.lastFoul.beneficiarySlot === 1 ? match.player1.name : match.player2.name}</strong>. Referee decision:
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  className={`btn ${match.lastFoul.playAgain ? "primary" : ""}`}
                  onClick={() => dispatchAction({ type: "FOUL_PLAY_AGAIN", playAgain: true })}
                >
                  🔁 Put {match.lastFoul.offenderSlot === 1 ? match.player1.name : match.player2.name} Back In (Play Again)
                </button>
                <button
                  className={`btn ${!match.lastFoul.playAgain ? "primary" : ""}`}
                  onClick={() => dispatchAction({ type: "FOUL_PLAY_AGAIN", playAgain: false })}
                >
                  ✅ {match.lastFoul.beneficiarySlot === 1 ? match.player1.name : match.player2.name} Plays
                </button>
                <button
                  className={`btn ${match.freeBallActive ? "primary" : ""}`}
                  onClick={() => dispatchAction({ type: "SET_FREE_BALL", active: !match.freeBallActive })}
                >
                  🎱 Free Ball
                </button>
              </div>
            </div>
          ) : null}

          {tiePrompt ? (
            <div style={{ marginTop: 12, padding: "10px 14px", borderRadius: 10, border: "1px solid #f59e0b", background: "#2a1b08", color: "#fef3c7", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ fontSize: 13 }}>
                ⚖️ <strong>Frame Tied ({match.player1.score}–{match.player2.score}):</strong> Play <strong>Re-spotted Black</strong> (pot Black +7 or Foul +7), or select tie-break winner:
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button className="btn" onClick={() => setTiePrompt(false)}>
                  ⚫ Continue (Re-spotted Black)
                </button>
                <button className="btn" onClick={() => { setTiePrompt(false); dispatchAction({ type: "COMPLETE_FRAME", winnerSlot: 1 }); }}>
                  Award Frame to {match.player1.name}
                </button>
                <button className="btn" onClick={() => { setTiePrompt(false); dispatchAction({ type: "COMPLETE_FRAME", winnerSlot: 2 }); }}>
                  Award Frame to {match.player2.name}
                </button>
              </div>
            </div>
          ) : null}

          <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
            <input
              placeholder="Audit reason for score correction..."
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              style={{ flex: "1 1 240px", padding: 8 }}
            />
            <button
              className="btn"
              onClick={() => {
                if (!correctionReason.trim()) return;
                const val = Number(prompt("Enter corrected score for active player:", String(match[match.activePlayer === 1 ? "player1" : "player2"].score)));
                if (!Number.isFinite(val)) return;
                dispatchAction({ type: "CORRECTION", playerSlot: match.activePlayer, newScore: val, reason: correctionReason.trim() });
                setCorrectionReason("");
              }}
            >
              📝 Audited Correction
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}

function CommentaryCaptionBanner({ tableKey = null } = {}) {
  const [caption, setCaption] = useState(null);

  useEffect(() => {
    let stopped = false;
    async function load() {
      try {
        const res = await fetch("/api/snooker/v1/commentary/state", { cache: "no-store" });
        const json = await res.json();
        if (stopped || !json?.ok) return;
        const s = json.settings || {};
        if (!s.enabled || s.emergency_mute || !s.captions_enabled) {
          setCaption(null);
          return;
        }
        const history = Array.isArray(json.history) ? json.history : [];
        const latest = history.find((item) => {
          if (!item || item.playback_status === "cancelled" || !item.script_text) return false;
          if (!tableKey) return true;
          return !item.table_key || item.table_key === tableKey || item.table_key === "tournament";
        });
        setCaption(latest || null);
      } catch {
        // Keep last valid caption state on transient network glitch
      }
    }
    load();
    const timer = window.setInterval(load, 3500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [tableKey]);

  if (!caption) return null;
  const speakerBadge =
    caption.speaker === "A"
      ? "Commentator A • Analyst"
      : caption.speaker === "B"
        ? "Commentator B • Presenter"
        : "Commentators A & B";
  return (
    <div
      style={{
        marginTop: 18,
        padding: "10px 18px",
        borderRadius: 12,
        border: "1px solid #355943",
        background: "rgba(10, 29, 20, 0.92)",
        display: "flex",
        alignItems: "center",
        gap: 12,
      }}
    >
      <span
        style={{
          padding: "4px 10px",
          borderRadius: 999,
          background: "#143d27",
          border: "1px solid #d9b44a",
          color: "#fde68a",
          fontSize: 11,
          fontWeight: 900,
          whiteSpace: "nowrap",
        }}
      >
        🎙 {speakerBadge}
      </span>
      <span style={{ fontSize: 15, color: "#f6f2e8", fontWeight: 600, lineHeight: 1.35 }}>
        {caption.script_text}
      </span>
    </div>
  );
}

export function SnookerTableDisplayPage({ tableKey = "t1" }) {
  const key = String(tableKey).toLowerCase();
  const [snapshot, setSnapshot] = useState(null);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    let stopped = false;
    async function poll() {
      try {
        const res = await fetch(`/api/snooker/v1/match-live/${encodeURIComponent(key)}`, { cache: "no-store" });
        const payload = await res.json();
        if (!stopped && payload?.ok) {
          setSnapshot(payload.snapshot);
          setConnected(true);
        }
      } catch {
        if (!stopped) setConnected(false);
      }
    }
    poll();
    const t = window.setInterval(poll, 3000);
    return () => { stopped = true; window.clearInterval(t); };
  }, [key]);

  const matchHighest = Math.max(
    Number(snapshot?.player1?.highestBreak || 0),
    Number(snapshot?.player2?.highestBreak || 0)
  );

  return (
    <main style={{ minHeight: "100vh", background: "#040d08", color: "#fff", padding: 36, fontFamily: "Inter, system-ui, sans-serif" }}>
      <div style={{ maxWidth: 1200, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "2px solid #d9b44a", paddingBottom: 16 }}>
          <div style={{ fontSize: 32, fontWeight: 950, color: "#d9b44a" }}>THE Q CLUB PASIGHAT • TABLE {key.toUpperCase()}</div>
          <div style={{ fontWeight: 800, color: connected ? "#7df0ad" : "#ff8c8c" }}>
            {connected ? "● LIVE SYNC" : "○ RECONNECTING..."}
          </div>
        </header>

        {!snapshot ? (
          <div style={{ padding: "80px 0", textAlign: "center", fontSize: 28, color: "#9fb3a6" }}>
            Table {key.toUpperCase()} ready for next tournament match…
          </div>
        ) : (
          <section style={{ marginTop: 32 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 24, alignItems: "center" }}>
              <div style={{ padding: 28, borderRadius: 20, border: snapshot.activePlayer === 1 ? "3px solid #d9b44a" : "1px solid #294735", background: "#0a1d14", textAlign: "center" }}>
                <div style={{ fontSize: 34, fontWeight: 900 }}>{snapshot.player1?.name}</div>
                <div style={{ fontSize: 96, fontWeight: 950, color: "#d9b44a" }}>{snapshot.player1?.score ?? 0}</div>
                <div style={{ fontSize: 22 }}>Frames: <strong>{snapshot.player1?.frames ?? 0}</strong> • High Break: <strong>{snapshot.player1?.highestBreak ?? 0}</strong></div>
              </div>

              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 20, color: "#9fb3a6", fontWeight: 800 }}>FRAME {snapshot.currentFrame}</div>
                <div style={{ fontSize: 28, fontWeight: 950, margin: "8px 0" }}>BEST OF {snapshot.bestOfFrames}</div>
                <div style={{ padding: "12px 20px", borderRadius: 14, background: "#143524", border: "2px solid #7df0ad", marginTop: 12 }}>
                  <div style={{ fontSize: 13, color: "#7df0ad", fontWeight: 800 }}>CURRENT BREAK</div>
                  <div style={{ fontSize: 48, fontWeight: 950 }}>{snapshot.currentBreak ?? 0}</div>
                </div>
              </div>

              <div style={{ padding: 28, borderRadius: 20, border: snapshot.activePlayer === 2 ? "3px solid #d9b44a" : "1px solid #294735", background: "#0a1d14", textAlign: "center" }}>
                <div style={{ fontSize: 34, fontWeight: 900 }}>{snapshot.player2?.name}</div>
                <div style={{ fontSize: 96, fontWeight: 950, color: "#d9b44a" }}>{snapshot.player2?.score ?? 0}</div>
                <div style={{ fontSize: 22 }}>Frames: <strong>{snapshot.player2?.frames ?? 0}</strong> • High Break: <strong>{snapshot.player2?.highestBreak ?? 0}</strong></div>
              </div>
            </div>

            <div style={{ marginTop: 24, textAlign: "center", fontSize: 22, color: "#d9b44a", fontWeight: 800 }}>
              Match Highest Break: {matchHighest}
            </div>
            <CommentaryCaptionBanner tableKey={key} />
          </section>
        )}
      </div>
    </main>
  );
}

export function TournamentLiveDisplayPage({ data } = {}) {
  const { tournamentId: paramTournamentId } = useParams();
  const tournamentId = paramTournamentId || data?.tournaments?.[0]?.id || "";
  const [payload, setPayload] = useState(null);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    let stopped = false;
    async function load() {
      try {
        const res = await fetch(`/api/snooker/v1/tournaments/display/${encodeURIComponent(tournamentId)}`, { cache: "no-store" });
        const json = await res.json();
        if (!stopped && json?.ok) {
          setPayload(json);
          setConnected(true);
        }
      } catch {
        if (!stopped) setConnected(false);
      }
    }
    load();
    const timer = window.setInterval(load, 3500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [tournamentId]);

  const br = payload?.breakRecords;
  const t1 = payload?.liveTables?.t1;
  const t2 = payload?.liveTables?.t2;
  const statsById = new Map((payload?.leaderboard || []).map((r) => [r.playerId, r]));

  function renderStatsSubline(playerId, matchFrames, matchHb) {
    const s = statsById.get(playerId);
    const won = s?.matchesWon ?? 0;
    const lost = s?.matchesLost ?? 0;
    const fw = s?.framesWon ?? matchFrames ?? 0;
    const fl = s?.framesLost ?? 0;
    const hb = Math.max(Number(matchHb || 0), Number(s?.highestBreak || 0));
    return (
      <div style={{ fontSize: 14, color: "#c2d4c8", marginTop: 6, lineHeight: 1.45 }}>
        <div>W: <strong style={{ color: "#7df0ad" }}>{won}</strong> • L: <strong style={{ color: "#fca5a5" }}>{lost}</strong></div>
        <div>Frames: {fw}-{fl} • HB: <strong style={{ color: "#f2d16b" }}>{hb}</strong></div>
      </div>
    );
  }

  return (
    <main style={{ minHeight: "100vh", background: "#050f0a", color: "#f7fbf8", padding: "18px 26px", fontFamily: "Inter, system-ui, sans-serif", boxSizing: "border-box" }}>
      <div style={{ width: "100%", margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "2px solid #d9b44a", paddingBottom: 12 }}>
          <div>
            <div style={{ color: "#d9b44a", fontWeight: 900, fontSize: 15, letterSpacing: "0.08em" }}>{payload?.tournament?.venue || "The Q Club Pasighat"} • LIVE 2-TABLE TOURNAMENT TV</div>
            <h1 style={{ margin: "2px 0 0", fontSize: "clamp(28px, 2.4vw, 42px)" }}>{payload?.tournament?.name || tournamentId}</h1>
          </div>
          <div style={{ fontWeight: 900, fontSize: 18, color: connected ? "#7df0ad" : "#ff8c8c" }}>
            {connected ? "● LIVE" : "○ RECONNECTING"}
          </div>
        </header>

        <CommentaryCaptionBanner />

        {/* Dual-Table Live Scoreboard (Table 1 & Table 2) */}
        <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 22, marginTop: 18 }}>
          {[
            { key: "t1", tbl: "T1", label: "TABLE 1 • LIBERWIN 12×6", m: t1 },
            { key: "t2", tbl: "T2", label: "TABLE 2 • WIRAKA 777 12×6", m: t2 },
          ].map(({ key, tbl, label, m }) => {
            const nextForTable = (payload?.upcomingFixtures || []).find((f) => (f.tableNumber || "T1") === tbl);
            return (
            <div key={key} style={{ padding: "24px 28px", borderRadius: 20, border: m?.player1 ? "2px solid #d9b44a" : "1px solid #294735", background: "#0a1d14" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <span style={{ color: "#d9b44a", fontWeight: 900, fontSize: 16, letterSpacing: "0.06em" }}>{label}</span>
                <span style={{ fontSize: 14, color: m?.player1 ? "#7df0ad" : "#9fb3a6", fontWeight: 800 }}>
                  {m?.player1 ? `FRAME ${m.currentFrame || 1} • BEST OF ${m.bestOfFrames || 3}` : nextForTable ? "NEXT UP" : "STANDBY"}
                </span>
              </div>
              {m?.player1 ? (
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 16 }}>
                  <div style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center" }}>
                    <PlayerAvatar name={m.player1.name} photoUrl={m.player1.photoUrl} size={88} />
                    <div style={{ fontSize: "clamp(22px, 1.8vw, 32px)", fontWeight: 900, marginTop: 8 }}>{m.player1.name}</div>
                    <div style={{ fontSize: "clamp(60px, 5vw, 92px)", fontWeight: 950, color: "#f2d16b", lineHeight: 1.02 }}>{m.player1.score ?? 0}</div>
                    <div style={{ fontSize: 15, color: "#7df0ad", fontWeight: 800 }}>Match Frames: {m.player1.frames ?? 0}</div>
                    {renderStatsSubline(m.player1.id, m.player1.frames, m.player1.highestBreak)}
                  </div>
                  <div style={{ textAlign: "center", padding: "12px 18px", borderRadius: 16, background: "#0e2b1d", border: "1px solid #2e6045" }}>
                    <div style={{ fontSize: 13, color: "#7df0ad", fontWeight: 800, letterSpacing: "0.08em" }}>BREAK</div>
                    <div style={{ fontSize: "clamp(36px, 3vw, 54px)", fontWeight: 950 }}>{m.currentBreak ?? 0}</div>
                  </div>
                  <div style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center" }}>
                    <PlayerAvatar name={m.player2?.name} photoUrl={m.player2?.photoUrl} size={88} />
                    <div style={{ fontSize: "clamp(22px, 1.8vw, 32px)", fontWeight: 900, marginTop: 8 }}>{m.player2?.name}</div>
                    <div style={{ fontSize: "clamp(60px, 5vw, 92px)", fontWeight: 950, color: "#f2d16b", lineHeight: 1.02 }}>{m.player2?.score ?? 0}</div>
                    <div style={{ fontSize: 15, color: "#7df0ad", fontWeight: 800 }}>Match Frames: {m.player2?.frames ?? 0}</div>
                    {renderStatsSubline(m.player2?.id, m.player2?.frames, m.player2?.highestBreak)}
                  </div>
                </div>
              ) : nextForTable ? (
                <div style={{ display: "flex", justifyContent: "space-around", alignItems: "center", padding: "20px 0", gap: 12 }}>
                  <div style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center" }}>
                    <PlayerAvatar name={nextForTable.player1Name} photoUrl={nextForTable.player1Photo} size={78} />
                    <strong style={{ marginTop: 8, fontSize: "clamp(20px, 1.6vw, 26px)" }}>{nextForTable.player1Name}</strong>
                    {renderStatsSubline(nextForTable.player1Id, 0, 0)}
                  </div>
                  <strong style={{ color: "#f2d16b", fontSize: 28 }}>VS</strong>
                  <div style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center" }}>
                    <PlayerAvatar name={nextForTable.player2Name} photoUrl={nextForTable.player2Photo} size={78} />
                    <strong style={{ marginTop: 8, fontSize: "clamp(20px, 1.6vw, 26px)" }}>{nextForTable.player2Name}</strong>
                    {renderStatsSubline(nextForTable.player2Id, 0, 0)}
                  </div>
                </div>
              ) : (
                <div style={{ padding: "36px 0", textAlign: "center", color: "#9fb3a6", fontSize: 18 }}>Ready for next match</div>
              )}
            </div>
            );
          })}
        </section>

        <section style={{ display: "grid", gridTemplateColumns: "1.8fr 1fr", gap: 22, marginTop: 22 }}>
          <div style={{ padding: "22px 26px", borderRadius: 20, border: "1px solid #294735", background: "#0a1d14" }}>
            <h2 style={{ marginTop: 0, color: "#d9b44a", fontSize: 22 }}>Group Standings & Player Leaderboard</h2>
            {(payload?.groupStandings || []).length > 0 ? (
              <div style={{ display: "grid", gap: 16 }}>
                {payload.groupStandings.map((g) => (
                  <div key={g.groupName}>
                    <div style={{ fontWeight: 800, color: "#7df0ad", marginBottom: 8, fontSize: 16 }}>{g.groupName}</div>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 16 }}>
                      <thead>
                        <tr style={{ textAlign: "left", borderBottom: "1px solid #294735", color: "#9fb3a6" }}>
                          <th>#</th><th>Player</th><th>P</th><th>W</th><th>L</th><th>FW</th><th>FL</th><th>Diff</th><th>Pts</th><th>HB</th>
                        </tr>
                      </thead>
                      <tbody>
                        {g.standings.map((r) => (
                          <tr key={r.playerId} style={{ borderBottom: "1px solid #163324" }}>
                            <td>{r.rank}</td><td><strong>{r.playerName}</strong></td><td>{r.played}</td><td>{r.wins}</td><td>{r.losses}</td><td>{r.framesWon}</td><td>{r.framesLost}</td><td>{r.framesDiff}</td><td><strong>{r.points}</strong></td><td>{r.highestBreak}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #294735", color: "#9fb3a6" }}>
                    <th>#</th><th>Player</th><th>P</th><th>W</th><th>FW</th><th>HB</th>
                  </tr>
                </thead>
                <tbody>
                  {(payload?.leaderboard || []).slice(0, 10).map((r) => (
                    <tr key={r.playerId} style={{ borderBottom: "1px solid #163324" }}>
                      <td>{r.position}</td><td><strong>{r.playerName}</strong></td><td>{r.matchesPlayed}</td><td>{r.matchesWon}</td><td>{r.framesWon}</td><td>{r.highestBreak}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div style={{ display: "grid", gap: 16 }}>
            <div style={{ padding: 18, borderRadius: 16, border: "2px solid #d9b44a", background: "#12291c" }}>
              <h2 style={{ marginTop: 0, color: "#d9b44a" }}>Tournament High Breaks</h2>
              <div style={{ fontSize: 48, fontWeight: 950 }}>{br?.highestScore || 0}</div>
              <div style={{ color: "#7df0ad", fontWeight: 800 }}>
                {(br?.highestBreak || []).map((b) => b.playerName).join(" / ") || "No breaks recorded yet"}
              </div>
              <div style={{ marginTop: 12, fontSize: 14, color: "#c2d4c8" }}>
                2nd: {br?.secondScore || 0} • 3rd: {br?.thirdScore || 0}
              </div>
              <div style={{ marginTop: 6, fontSize: 13, color: "#9fb3a6" }}>
                50+ Breaks: {br?.total50Plus || 0} • Centuries: {br?.totalCenturies || 0}
              </div>
            </div>

            <div style={{ padding: 18, borderRadius: 16, border: "1px solid #294735", background: "#0a1d14" }}>
              <h2 style={{ marginTop: 0, color: "#d9b44a" }}>Upcoming Fixtures (Table 1 &amp; Table 2)</h2>
              {(payload?.upcomingFixtures || []).length === 0 ? (
                <div style={{ color: "#9fb3a6" }}>No upcoming scheduled fixtures.</div>
              ) : (
                <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
                  {payload.upcomingFixtures.slice(0, 14).map((f, idx) => {
                    const tbl = f.tableNumber || (idx % 2 === 0 ? "T1" : "T2");
                    return (
                      <div key={f.id || idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 8, background: "#0e261a" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ color: "#d9b44a", fontWeight: 800 }}>{f.groupName} R{f.roundNumber}:</span>
                          <PlayerAvatar name={f.player1Name} photoUrl={f.player1Photo} size={24} />
                          <strong>{f.player1Name}</strong>
                          <span style={{ color: "#9fb3a6" }}>vs</span>
                          <PlayerAvatar name={f.player2Name} photoUrl={f.player2Photo} size={24} />
                          <strong>{f.player2Name}</strong>
                        </div>
                        <span style={{ padding: "3px 8px", borderRadius: 6, fontSize: 11, fontWeight: 900, whiteSpace: "nowrap", background: tbl === "T1" ? "#3b2f0b" : "#0e3321", color: tbl === "T1" ? "#f2d16b" : "#7df0ad", border: "1px solid currentColor" }}>
                          {tbl === "T1" ? "TABLE 1" : "TABLE 2"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

export function TournamentLivestreamOverlay({ data } = {}) {
  const { tournamentId: paramTournamentId } = useParams();
  const tournamentId = paramTournamentId || data?.tournaments?.[0]?.id || "";
  const [payload, setPayload] = useState(null);

  useEffect(() => {
    const prevBodyBg = document.body.style.background;
    const prevHtmlBg = document.documentElement.style.background;
    document.body.style.background = "transparent";
    document.documentElement.style.background = "transparent";
    return () => {
      document.body.style.background = prevBodyBg;
      document.documentElement.style.background = prevHtmlBg;
    };
  }, []);

  useEffect(() => {
    let stopped = false;
    async function load() {
      try {
        const res = await fetch(`/api/snooker/v1/tournaments/display/${encodeURIComponent(tournamentId)}`, { cache: "no-store" });
        const json = await res.json();
        if (!stopped && json?.ok) setPayload(json);
      } catch {
        // Keep last state
      }
    }
    load();
    const timer = window.setInterval(load, 2500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [tournamentId]);

  const m = payload?.liveMatches?.[0];
  if (!m) return null;

  return (
    <div style={{ position: "fixed", bottom: 24, left: 24, right: 24, display: "flex", justifyContent: "center", pointerEvents: "none", fontFamily: "Inter, system-ui, sans-serif" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 20, padding: "12px 24px", borderRadius: 14, background: "rgba(6, 18, 12, 0.92)", border: "2px solid #d9b44a", color: "#fff" }}>
        <strong>{m.player1?.name}</strong>
        <span style={{ fontSize: 24, fontWeight: 950, color: "#d9b44a" }}>{m.player1?.score ?? 0}</span>
        <span style={{ fontSize: 14, color: "#9fb3a6" }}>({m.player1?.frames ?? 0}) — ({m.player2?.frames ?? 0})</span>
        <span style={{ fontSize: 24, fontWeight: 950, color: "#d9b44a" }}>{m.player2?.score ?? 0}</span>
        <strong>{m.player2?.name}</strong>
        <span style={{ borderLeft: "1px solid #355943", paddingLeft: 16, color: "#7df0ad", fontWeight: 800 }}>
          BREAK {m.currentBreak ?? 0} • THB {payload?.breakRecords?.highestScore ?? 0}
        </span>
      </div>
    </div>
  );
}

export function TournamentLogisticsPage({ data, commit }) {
  const tournaments = data?.tournaments || [];
  const [selectedTid, setSelectedTid] = useState(tournaments[0]?.id || "");
  const activeTid = selectedTid || tournaments[0]?.id || "";
  const tvChannelMode = String(data?.tvChannelMode || "auto");
  const displayHref = activeTid ? `/tournament/display/${activeTid}` : "/tournament/display";
  const overlayHref = activeTid ? `/tournament/overlay/${activeTid}` : "/tournament/overlay";
  const drawHref = activeTid ? `/tournament-draw?id=${encodeURIComponent(activeTid)}` : "/tournament-draw";
  const drawDisplayHref = activeTid ? `/tournament-draw-display?id=${encodeURIComponent(activeTid)}` : "/tournament-draw-display";

  const sections = [
    {
      title: "1. Live Match Scorers (Referees)",
      subtitle: "Open on the scoring laptop/tablet to enter points, fouls, free balls & frames.",
      items: [
        { label: "Table 1 Live Scorer", sub: "Liberwin 12×6 • Live scoring & break tracker", to: "/snooker/t1", badge: "T1 SCORER" },
        { label: "Table 2 Live Scorer", sub: "Wiraka 777 12×6 • Live scoring & break tracker", to: "/snooker/t2", badge: "T2 SCORER" },
      ],
    },
    {
      title: "2. TV & Broadcast Displays",
      subtitle: "Open full-screen on the 55-inch Hall TV, HDMI monitor, or streaming PC.",
      items: [
        { label: "Pro TV Broadcast (All-in-One)", sub: "Permanent Fully Kiosk URL: auto-switches Live Scores, Standings, Draw & Intro Videos", to: "/tv-pro", badge: "PRO TV" },
        { label: "Tournament TV Display (Both Tables)", sub: "Table 1 & Table 2 live scores, player photos, W-L, HB & upcoming matches", to: displayHref, badge: "MAIN TV" },
        { label: "Player Intro Videos & Photos TV", sub: "Full-screen continuous TV spotlight of player introduction videos, photos & stats", to: activeTid ? `/tv-profiles?id=${encodeURIComponent(activeTid)}` : "/tv-profiles", badge: "PROFILES TV" },
        { label: "Table 1 TV Display", sub: "Dedicated scoreboard display for Table 1", to: "/snooker/t1/display", badge: "T1 TV" },
        { label: "Table 2 TV Display", sub: "Dedicated scoreboard display for Table 2", to: "/snooker/t2/display", badge: "T2 TV" },
        { label: "Livestream Overlay", sub: "Lower-third broadcast overlay for Facebook / YouTube live", to: overlayHref, badge: "STREAM" },
        { label: "AI Commentary Control Room", sub: "2 AI commentators (English & Hindi), club/livestream audio & manual callouts", to: "/snooker/commentary", badge: "AI AUDIO" },
      ],
    },
    {
      title: "3. Draw, Registration & Standings",
      subtitle: "Manage players, run the Draw of Lots ceremony, and check fixtures/standings.",
      items: [
        { label: "Tournament Draw Operator", sub: "Run cryptographic Draw of Lots & assign T1/T2 matches", to: drawHref, badge: "DRAW" },
        { label: "Tournament Draw TV Display", sub: "Full-screen broadcast view for the Draw of Lots ceremony", to: drawDisplayHref, badge: "DRAW TV" },
        { label: "Tournament Registration", sub: "Register players, upload player photos & manage entries", to: "/tournament-register", badge: "REGISTER" },
        { label: "Fixtures & Brackets", sub: "Round-robin & knockout match schedule", to: "/fixtures", badge: "FIXTURES" },
        { label: "Leaderboard", sub: "Tournament standings & player rankings", to: "/leaderboard", badge: "STANDINGS" },
        { label: "Tournaments Overview", sub: "All club tournaments & rules", to: "/tournaments", badge: "EVENTS" },
      ],
    },
  ];

  return (
    <main style={{ minHeight: "100vh", background: "#06120c", color: "#f6f2e8", padding: "28px 24px 60px" }}>
      <div style={{ maxWidth: 1120, margin: "0 auto" }}>
        <header style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 16, borderBottom: "2px solid #d9b44a", paddingBottom: 16 }}>
          <div>
            <div style={{ fontSize: 12, letterSpacing: "0.14em", color: "#d9b44a", fontWeight: 800 }}>THE Q CLUB PASIGHAT • TOURNAMENT CONTROL HUB</div>
            <h1 style={{ margin: "6px 0 0", fontSize: 30, fontWeight: 950 }}>Tournament Logistics</h1>
          </div>
          {tournaments.length > 0 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <label htmlFor="logistics-tid" style={{ fontSize: 13, color: "#9fb3a6", fontWeight: 700 }}>Active Tournament:</label>
              <select
                id="logistics-tid"
                value={activeTid}
                onChange={(e) => setSelectedTid(e.target.value)}
                style={{ padding: "8px 12px", borderRadius: 8, background: "#0d2619", color: "#fff", border: "1px solid #355943", fontWeight: 700 }}
              >
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
          ) : null}
        </header>

        {typeof commit === "function" ? (
          <section style={{ marginTop: 18, padding: 16, borderRadius: 14, border: "1px solid #d9b44a", background: "#0b2418", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: "#d9b44a", fontWeight: 900, letterSpacing: "0.08em" }}>REMOTE TV CHANNEL (/tv-pro) — ZERO REMOTE TYPING</div>
              <div style={{ fontSize: 13, color: "#c2d4c8", marginTop: 2 }}>Set Fully Kiosk Start URL once to <strong>theqclubpasighat.com/tv-pro</strong>, then switch the TV from here:</div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {[
                { id: "auto", label: "📺 Auto (Smart Pro TV)" },
                { id: "welcome", label: "🏛️ Welcome" },
                { id: "registration", label: "📝 Registration" },
                { id: "waiting_for_draw", label: "⏳ Waiting for Draw" },
                { id: "draw", label: "🎰 Draw Ceremony" },
                { id: "scores", label: "🎱 Live Scores" },
                { id: "fixtures", label: "📅 Fixtures" },
                { id: "knockout_bracket", label: "🏆 Knockout Bracket" },
                { id: "leaderboard", label: "📊 Leaderboard" },
                { id: "videos", label: "🎬 Intro Videos" },
                { id: "match_results", label: "✅ Results" },
                { id: "winner_presentation", label: "👑 Winner Presentation" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => commit({ ...data, tvChannelMode: opt.id, tvTournamentId: activeTid || data?.tvTournamentId || "" })}
                  style={{
                    padding: "8px 14px",
                    borderRadius: 10,
                    border: tvChannelMode === opt.id ? "2px solid #d9b44a" : "1px solid #355943",
                    background: tvChannelMode === opt.id ? "#184d31" : "#0a1d14",
                    color: tvChannelMode === opt.id ? "#fde68a" : "#e2ece6",
                    fontWeight: 800,
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        <div style={{ display: "grid", gap: 24, marginTop: 24 }}>
          {sections.map((sec) => (
            <section key={sec.title} style={{ padding: 20, borderRadius: 16, border: "1px solid #294735", background: "#0a1d14" }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900, color: "#fde68a" }}>{sec.title}</h2>
              <p style={{ margin: "4px 0 16px", fontSize: 13, color: "#9fb3a6" }}>{sec.subtitle}</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))", gap: 12 }}>
                {sec.items.map((item) => (
                  <Link
                    key={item.label}
                    to={item.to}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: 16,
                      borderRadius: 12,
                      border: "1px solid #355943",
                      background: "#0f291c",
                      color: "#fff",
                      textDecoration: "none",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong style={{ fontSize: 16 }}>{item.label}</strong>
                      <span style={{ fontSize: 10, fontWeight: 900, padding: "3px 8px", borderRadius: 999, background: "#143d27", border: "1px solid #d9b44a", color: "#fde68a" }}>
                        {item.badge}
                      </span>
                    </div>
                    <span style={{ fontSize: 12, color: "#9fb3a6", lineHeight: 1.4 }}>{item.sub}</span>
                    <span style={{ fontSize: 12, color: "#d9b44a", fontWeight: 800 }}>Open →</span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
