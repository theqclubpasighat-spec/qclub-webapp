import React, { useMemo, useState } from "react";
import { calculateTournamentSettlement } from "../lib/tournament-finance.js";
import { DEFAULT_ROUND_BEST_OF } from "../lib/tournament-knockout-engine.js";

export const TOURNAMENT_LIFECYCLE_STATES = [
  { id: "draft", label: "Draft", group: "upcoming" },
  { id: "registration_open", label: "Registration Open", group: "upcoming" },
  { id: "registration_closed", label: "Registration Closed", group: "upcoming" },
  { id: "draw_pending", label: "Draw Pending", group: "running" },
  { id: "draw_completed", label: "Draw Completed", group: "running" },
  { id: "in_progress", label: "In Progress", group: "running" },
  { id: "paused", label: "Paused", group: "running" },
  { id: "completed", label: "Completed", group: "finished" },
  { id: "archived", label: "Archived", group: "finished" },
  { id: "cancelled", label: "Cancelled", group: "finished" },
];

export function TournamentConfigModal({ initial, onSave, onClose }) {
  const [form, setForm] = useState(() => ({
    name: initial?.name || "Q Club In-House Snooker Open",
    month: initial?.month || new Date().toISOString().slice(0, 7),
    startDateTime: initial?.startDateTime || "",
    venue: initial?.venue || "The Q Club Pasighat",
    game: initial?.game || "snooker",
    status: initial?.status || "registration_open",
    format: initial?.format || "knockout",
    reds: Number(initial?.reds ?? 15),
    maxParticipants: Number(initial?.maxParticipants ?? 19),
    entryFee: Number(initial?.entryFee ?? 3000),
    handicapEnabled: Boolean(initial?.handicapEnabled),
    tableChargeRate: Number(initial?.tableChargeRate ?? 200),
    tableChargeUnit: initial?.tableChargeUnit || "per_frame",
    winnerPct: Number(initial?.winnerPct ?? 70),
    runnerUpPct: Number(initial?.runnerUpPct ?? 30),
    roundBestOf: { ...DEFAULT_ROUND_BEST_OF, ...(initial?.roundBestOf || {}) },
    registrationNote:
      initial?.registrationNote ||
      "Tournament starts at 6:00 PM sharp. Fixtures will be generated shortly after registration closes.",
  }));

  function handleSubmit(e) {
    e.preventDefault();
    if (!form.name.trim()) return;
    onSave({
      ...form,
      name: form.name.trim(),
      venue: form.venue.trim() || "The Q Club Pasighat",
      registrationNote: form.registrationNote.trim(),
    });
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(3, 10, 6, 0.82)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="card"
        style={{ width: "100%", maxWidth: 720, maxHeight: "90vh", overflowY: "auto" }}
      >
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{initial ? "Edit Tournament" : "Create Tournament"}</h2>
          <button type="button" className="btn secondary" onClick={onClose}>✕</button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <label>
            <div className="muted">Tournament Name</div>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <label>
            <div className="muted">Lifecycle Status</div>
            <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {TOURNAMENT_LIFECYCLE_STATES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </label>
          <label>
            <div className="muted">Format</div>
            <select className="input" value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value })}>
              <option value="knockout">Single Elimination Knockout</option>
              <option value="group_knockout">Group Stage + Knockout</option>
              <option value="round_robin">Round Robin</option>
            </select>
          </label>
          <label>
            <div className="muted">Number of Reds</div>
            <select className="input" value={form.reds} onChange={(e) => setForm({ ...form, reds: Number(e.target.value) })}>
              <option value={15}>15 Reds (Full Snooker)</option>
              <option value={10}>10 Reds</option>
              <option value={6}>6 Reds</option>
            </select>
          </label>
          <label>
            <div className="muted">Entry Fee (INR)</div>
            <input type="number" min={0} className="input" value={form.entryFee} onChange={(e) => setForm({ ...form, entryFee: Number(e.target.value) || 0 })} />
          </label>
          <label>
            <div className="muted">Max Participants</div>
            <input type="number" min={2} className="input" value={form.maxParticipants} onChange={(e) => setForm({ ...form, maxParticipants: Number(e.target.value) || 19 })} />
          </label>
          <label>
            <div className="muted">Table Charge (INR)</div>
            <input type="number" min={0} className="input" value={form.tableChargeRate} onChange={(e) => setForm({ ...form, tableChargeRate: Number(e.target.value) || 0 })} />
          </label>
          <label>
            <div className="muted">Billing Unit</div>
            <select className="input" value={form.tableChargeUnit} onChange={(e) => setForm({ ...form, tableChargeUnit: e.target.value })}>
              <option value="per_frame">Per Frame</option>
              <option value="per_match">Per Match</option>
            </select>
          </label>
          <label>
            <div className="muted">Winner Prize %</div>
            <input type="number" min={0} max={100} className="input" value={form.winnerPct} onChange={(e) => setForm({ ...form, winnerPct: Number(e.target.value) || 0 })} />
          </label>
          <label>
            <div className="muted">Runner-Up Prize %</div>
            <input type="number" min={0} max={100} className="input" value={form.runnerUpPct} onChange={(e) => setForm({ ...form, runnerUpPct: Number(e.target.value) || 0 })} />
          </label>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
          <input type="checkbox" checked={form.handicapEnabled} onChange={(e) => setForm({ ...form, handicapEnabled: e.target.checked })} />
          <span>Enable Handicap (unchecked = scratch / handicap disabled)</span>
        </label>

        <div style={{ marginTop: 14 }}>
          <div className="muted" style={{ marginBottom: 6 }}>Best-of-N Frames Per Round</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8 }}>
            {[
              ["preliminary", "Preliminary"],
              ["round_of_16", "Round of 16"],
              ["quarterfinal", "Quarterfinal"],
              ["semifinal", "Semifinal"],
              ["final", "Final"],
            ].map(([k, label]) => (
              <label key={k}>
                <div style={{ fontSize: 12 }}>{label}</div>
                <select
                  className="input"
                  value={form.roundBestOf?.[k] ?? 3}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      roundBestOf: { ...form.roundBestOf, [k]: Number(e.target.value) },
                    })
                  }
                >
                  {[1, 3, 5, 7, 9].map((n) => (
                    <option key={n} value={n}>BO{n}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>

        <div className="row" style={{ justifyContent: "flex-end", marginTop: 16, gap: 10 }}>
          <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save Tournament</button>
        </div>
      </form>
    </div>
  );
}

function getActorScope(token) {
  const raw = String(token || "").trim();
  if (!raw) return "anon";
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `u_${(h >>> 0).toString(16)}`;
}

function getPendingOpStorageKey(tid, token) {
  const envOrigin = typeof window !== "undefined" && window.location ? window.location.origin : "ssr";
  return `qclub_pending_stl_op_v1:${envOrigin}:${tid}:${getActorScope(token)}`;
}

export function generateSettlementOperationId(tid) {
  if (typeof globalThis !== "undefined" && globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return `op_stl_${tid}_${globalThis.crypto.randomUUID()}`;
  }
  return `op_stl_${tid}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function readPendingSettlementOp(tid, token) {
  if (typeof window === "undefined" || !tid) return null;
  try {
    const raw = window.localStorage.getItem(getPendingOpStorageKey(tid, token));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.tournamentId !== tid || !parsed.operationId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePendingSettlementOp(tid, token, meta) {
  if (typeof window === "undefined" || !tid || !meta?.operationId) return;
  try {
    window.localStorage.setItem(
      getPendingOpStorageKey(tid, token),
      JSON.stringify({
        operationId: String(meta.operationId),
        tournamentId: String(tid),
        expectedRevision: Number(meta.expectedRevision ?? 0),
        inputDigest: String(meta.inputDigest || ""),
        createdAt: String(meta.createdAt || new Date().toISOString()),
      })
    );
  } catch {}
}

function clearPendingSettlementOp(tid, token) {
  if (typeof window === "undefined" || !tid) return;
  try {
    window.localStorage.removeItem(getPendingOpStorageKey(tid, token));
  } catch {}
}

export function TournamentSettlementModal({ tournament, fixtures = [], onLockSettlement, onClose }) {
  const [serverData, setServerData] = useState(null);
  const [serverLoadFailed, setServerLoadFailed] = useState(false);
  const [serverError, setServerError] = useState("");
  const [pendingOp, setPendingOp] = useState(() => {
    let token = "";
    try {
      token = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("qclub_admin_access_token_v2") || "" : "";
    } catch {}
    return readPendingSettlementOp(tournament?.id || "", token);
  });
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState({
    participants: false,
    collections: false,
    tableRevenue: false,
    prizes: false,
    audit: false,
  });

  const tid = tournament?.id || "";

  const loadAuthoritativeFinance = React.useCallback(async () => {
    if (!tid) return;
    let token = "";
    try {
      token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    } catch {}
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(tid)}/finance`, {
        headers: token ? { Authorization: "Bearer " + token } : {},
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok && json?.settlement) {
        setServerData(json);
        setServerLoadFailed(false);
        setServerError("");

        const storedPending = readPendingSettlementOp(tid, token);
        if (storedPending) {
          const hist = Array.isArray(json.settlementHistory) ? json.settlementHistory : [];
          const matched = hist.find((h) => h?.operation_id === storedPending.operationId);
          if (matched) {
            clearPendingSettlementOp(tid, token);
            setPendingOp(null);
          } else if (json.lockedSettlement || (json.settlement?.inputDigest && storedPending.inputDigest && json.settlement.inputDigest !== storedPending.inputDigest)) {
            clearPendingSettlementOp(tid, token);
            setPendingOp(null);
            setServerError("Authoritative tournament inputs changed since your previous lock attempt. Please review the updated figures before confirming.");
          } else {
            setPendingOp(storedPending);
          }
        }
      } else {
        setServerLoadFailed(true);
        setServerError(
          json?.error
            ? `Authoritative finance unavailable (${json.error}) — showing indicative read-only calculation. Locking disabled.`
            : "Authoritative finance unavailable — showing indicative read-only calculation. Locking disabled."
        );
      }
    } catch {
      setServerLoadFailed(true);
      setServerError("Offline or server unreachable — showing indicative read-only calculation. Authoritative settlement locking is disabled.");
    }
  }, [tid]);

  React.useEffect(() => {
    loadAuthoritativeFinance();
  }, [loadAuthoritativeFinance]);

  const localFallback = useMemo(
    () =>
      calculateTournamentSettlement({
        tournament,
        registrations: tournament?.registrations || [],
        paymentEvents: tournament?.paymentEvents || [],
        refundEvents: tournament?.refundEvents || [],
        fixtures,
        adjustments: tournament?.financialAdjustments || [],
      }),
    [tournament, fixtures]
  );

  const settlement = serverData?.settlement || localFallback;
  const history = serverData?.settlementHistory || (Array.isArray(tournament?.settlementHistory) ? tournament.settlementHistory : []);
  const activeLocked = serverData?.lockedSettlement || history.find((h) => h?.status === "locked");
  const currentMaxRev = history.reduce((max, h) => Math.max(max, Number(h?.revision || 0)), 0);
  const canAttemptLock = Boolean(serverData) && !serverLoadFailed && !activeLocked && Boolean(settlement.lockEligible);

  async function handleLock() {
    if (busy || !canAttemptLock) return;
    if (!confirm("Confirm and lock this tournament financial settlement? Locked settlements are immutable in audit history.")) return;
    setBusy(true);
    setServerError("");
    let token = "";
    try {
      token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    } catch {}
    const existingPending = pendingOp || readPendingSettlementOp(tid, token);
    const canReusePending =
      existingPending &&
      existingPending.expectedRevision === currentMaxRev &&
      (!existingPending.inputDigest || existingPending.inputDigest === settlement.inputDigest);
    const operationId = canReusePending ? existingPending.operationId : generateSettlementOperationId(tid);
    const pendingMeta = {
      operationId,
      tournamentId: tid,
      expectedRevision: currentMaxRev,
      inputDigest: settlement.inputDigest || "",
      createdAt: new Date().toISOString(),
    };
    writePendingSettlementOp(tid, token, pendingMeta);
    setPendingOp(pendingMeta);

    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(tid)}/lock-settlement`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({
          operationId,
          expectedRevision: currentMaxRev,
          expectedInputDigest: settlement.inputDigest || undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok && json?.settlement) {
        clearPendingSettlementOp(tid, token);
        setPendingOp(null);
        setServerData((prev) => ({
          ...(prev || {}),
          settlement: json.settlement.summary || settlement,
          lockedSettlement: json.settlement,
          isLocked: true,
          settlementHistory: [json.settlement, ...history.filter((h) => h.id !== json.settlement.id)],
        }));
        if (typeof onLockSettlement === "function") onLockSettlement(json.settlement);
        return;
      }
      if (res.status >= 400 && res.status < 500 && json?.error) {
        clearPendingSettlementOp(tid, token);
        setPendingOp(null);
        if (String(json.error).includes("SETTLEMENT_INPUT_CHANGED")) {
          setServerError("Financial inputs changed while confirming. Reloading authoritative figures — please review and confirm again.");
          await loadAuthoritativeFinance();
          return;
        }
        setServerError(String(json.error));
        return;
      }
      // Ambiguous 5xx or malformed response: retain pendingOp for safe idempotent retry
      setServerError(`Uncertain server response (HTTP ${res.status}). Pending operation preserved for safe retry.`);
    } catch {
      // Network/timeout failure: retain pendingOp in durable storage; NEVER create an offline lock
      setServerError("Network error while locking settlement — pending operation preserved. Retry once reconnected.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReverse(settlementId) {
    const reason = prompt("Enter authorized reason for reversing this locked settlement:");
    if (!reason || !reason.trim()) return;
    setBusy(true);
    setServerError("");
    let token = "";
    try {
      token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    } catch {}
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(tid)}/reverse-settlement`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({ settlementId, reason: reason.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setServerError(json?.error || "Reversal failed");
      } else {
        setServerData((prev) => ({
          ...(prev || {}),
          settlementHistory: history.map((h) => (h.id === settlementId ? json.settlement : h)),
        }));
      }
    } catch (err) {
      setServerError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (k) => setExpanded((prev) => ({ ...prev, [k]: !prev[k] }));

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(3, 10, 6, 0.82)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <div className="card" style={{ width: "100%", maxWidth: 740, maxHeight: "92vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>Financial Settlement • {tournament?.name}</h2>
            <div className="muted" style={{ fontSize: 12 }}>
              {serverData && !serverLoadFailed ? "Authoritative Server & DB Fixtures" : "Offline Indicative Preview (Read-Only)"} • Status:{" "}
              {activeLocked ? "FINALIZED • LOCKED" : settlement.isProvisional ? "PROVISIONAL ESTIMATE" : "ELIGIBLE FOR FINAL LOCK"}
            </div>
          </div>
          <button type="button" className="btn secondary" onClick={onClose}>✕</button>
        </div>

        {/* Summary Cards */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 14 }}>
          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #294735", background: "#0a1d14" }}>
            <div className="muted" style={{ fontSize: 11 }}>CONFIRMED NET</div>
            <div style={{ fontSize: 20, fontWeight: 900 }}>₹{settlement.confirmedNetCollection}</div>
          </div>
          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #294735", background: "#0a1d14" }}>
            <div className="muted" style={{ fontSize: 11 }}>TABLE REVENUE</div>
            <div style={{ fontSize: 20, fontWeight: 900 }}>₹{settlement.tableRevenue}</div>
          </div>
          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #d9b44a", background: "#122b1d" }}>
            <div className="muted" style={{ fontSize: 11 }}>PRIZE POOL</div>
            <div style={{ fontSize: 20, fontWeight: 900, color: "#fde68a" }}>₹{settlement.distributablePrizePool}</div>
          </div>
          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #294735", background: "#0a1d14" }}>
            <div className="muted" style={{ fontSize: 11 }}>OUTSTANDING</div>
            <div style={{ fontSize: 20, fontWeight: 900 }}>₹{settlement.outstandingAmount ?? 0}</div>
          </div>
        </div>

        {/* Expandable Category Sections (P1-22) */}
        <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #294735" }}>
            <div className="row" style={{ justifyContent: "space-between", cursor: "pointer" }} onClick={() => toggle("participants")}>
              <strong>1. Participants ({settlement.totalRegistrations ?? settlement.registeredParticipants} Total • {settlement.fullyPaidParticipants} Full Paid • {settlement.partiallyPaidParticipants} Partial • {settlement.unpaidParticipants} Unpaid)</strong>
              <span>{expanded.participants ? "▲" : "▼"}</span>
            </div>
            {expanded.participants ? (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 8 }}>
                <div>Total Registrations: <strong>{settlement.totalRegistrations ?? settlement.registeredParticipants}</strong></div>
                <div>Active Participants: <strong>{settlement.registeredParticipants}</strong></div>
                <div>Fully Paid: <strong>{settlement.fullyPaidParticipants}</strong></div>
                <div>Partially Paid: <strong>{settlement.partiallyPaidParticipants}</strong></div>
                <div>Unpaid: <strong>{settlement.unpaidParticipants}</strong></div>
                <div>Withdrawn: <strong>{settlement.withdrawnParticipants ?? 0}</strong></div>
                <div>Refunded: <strong>{settlement.refundedParticipants ?? 0}</strong></div>
                <div>Waived / Complimentary: <strong>{settlement.waivedParticipants ?? 0}</strong></div>
              </div>
            ) : null}
          </div>

          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #294735" }}>
            <div className="row" style={{ justifyContent: "space-between", cursor: "pointer" }} onClick={() => toggle("collections")}>
              <strong>2. Collections (Gross ₹{settlement.grossCollection} • Refunds ₹{settlement.refundsTotal} • Net ₹{settlement.confirmedNetCollection})</strong>
              <span>{expanded.collections ? "▲" : "▼"}</span>
            </div>
            {expanded.collections ? (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 8 }}>
                <div>Expected Collections: <strong>₹{settlement.expectedCollections ?? 0}</strong></div>
                <div>Cash: <strong>₹{settlement.cashCollected}</strong></div>
                <div>Manual Shop UPI: <strong>₹{settlement.upiCollected}</strong></div>
                <div>Cashfree Online: <strong>₹{settlement.cashfreeCollected}</strong></div>
                <div>Gross Confirmed: <strong>₹{settlement.grossCollection}</strong></div>
                <div>Confirmed Refunds: <strong>₹{settlement.refundsTotal}</strong></div>
                <div>Pending Refunds: <strong>₹{settlement.pendingRefundsTotal ?? 0}</strong></div>
                <div>Outstanding: <strong>₹{settlement.outstandingAmount ?? 0}</strong></div>
              </div>
            ) : null}
          </div>

          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #294735" }}>
            <div className="row" style={{ justifyContent: "space-between", cursor: "pointer" }} onClick={() => toggle("tableRevenue")}>
              <strong>3. Table Revenue ({settlement.actualFramesPlayed ?? settlement.chargeableFrames} Played Frames • {settlement.walkoverCount ?? 0} Walkovers • ₹{settlement.tableRevenue})</strong>
              <span>{expanded.tableRevenue ? "▲" : "▼"}</span>
            </div>
            {expanded.tableRevenue ? (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 8 }}>
                <div>Actual Frames Played: <strong>{settlement.actualFramesPlayed ?? settlement.chargeableFrames}</strong></div>
                <div>Chargeable Frames: <strong>{settlement.chargeableFrames}</strong></div>
                <div>Chargeable Matches: <strong>{settlement.chargeableMatches}</strong></div>
                <div>Walkovers (₹0): <strong>{settlement.walkoverCount ?? 0}</strong></div>
                <div>Byes (₹0): <strong>{settlement.byeCount ?? 0}</strong></div>
                <div>Conceded Matches: <strong>{settlement.concededMatchCount ?? 0}</strong></div>
                <div>Billing Unit: <strong>{settlement.tableChargeUnit}</strong></div>
                <div>Billing Rate: <strong>₹{settlement.tableChargeRate}</strong></div>
              </div>
            ) : null}
          </div>

          <div style={{ padding: 10, borderRadius: 10, border: "1px solid #294735" }}>
            <div className="row" style={{ justifyContent: "space-between", cursor: "pointer" }} onClick={() => toggle("prizes")}>
              <strong>4. Prize Settlement (Winner {settlement.winnerPct}%: ₹{settlement.winnerPrize} • Runner-Up {settlement.runnerUpPct}%: ₹{settlement.runnerUpPrize})</strong>
              <span>{expanded.prizes ? "▲" : "▼"}</span>
            </div>
            {expanded.prizes ? (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 8 }}>
                <div>Distributable Pool: <strong>₹{settlement.distributablePrizePool}</strong></div>
                <div>Rounding Balance: <strong>₹{settlement.roundingRemainder}</strong></div>
                <div>Winner ({settlement.winnerPct}%): <strong>₹{settlement.winnerPrize}</strong></div>
                <div>Runner-Up ({settlement.runnerUpPct}%): <strong>₹{settlement.runnerUpPrize}</strong></div>
              </div>
            ) : null}
          </div>
        </div>

        {serverData?.auditDiscrepancy ? (
          <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: "#7f1d1d", border: "1px solid #f87171", color: "#fff", fontSize: 13 }}>
            <strong>🚨 AUDIT DISCREPANCY DETECTED:</strong> Underlying tournament records differ from the locked settlement snapshot.
            {(serverData.auditDiscrepancyDetails || []).map((msg, i) => (
              <div key={i} style={{ marginTop: 4 }}>• {msg}</div>
            ))}
          </div>
        ) : null}

        {/* Blocking Discrepancy & Audit Warnings (P0-18 / P0-25) */}
        {!settlement.lockEligible ? (
          <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: "#7f1d1d", color: "#fff", fontSize: 13 }}>
            <strong>⚠️ Settlement Locking Blocked:</strong> {(settlement.lockBlockingReasons || []).join(", ")}
            {(settlement.discrepancies || []).map((d, i) => (
              <div key={i} style={{ marginTop: 4 }}>• {d.message}</div>
            ))}
          </div>
        ) : null}

        {serverError ? (
          <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: "#7f1d1d", color: "#fff", fontSize: 13 }}>
            {serverError}
          </div>
        ) : null}

        {history.length > 0 ? (
          <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid #294735", fontSize: 12 }}>
            <strong>Settlement History ({history.length}):</strong>
            {history.map((h) => (
              <div key={h.id || h.settlementId} className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
                <span className="muted">
                  Rev #{h.revision || 1} • {String(h.status || "").toUpperCase()} • {h.locked_at || h.lockedAt} • By {h.locked_by || h.lockedBy}
                </span>
                {h.status === "locked" && h.id ? (
                  <button type="button" className="btn danger" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => handleReverse(h.id)}>
                    Reverse
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        {pendingOp && !activeLocked ? (
          <div style={{ marginTop: 10, padding: 8, borderRadius: 8, background: "#78350f", color: "#fde68a", fontSize: 12 }}>
            ⏳ Pending settlement confirmation recovered (`{pendingOp.operationId}`). Click Confirm & Lock to safely retry idempotently.
          </div>
        ) : null}

        <div className="row" style={{ justifyContent: "flex-end", marginTop: 16, gap: 10 }}>
          <button type="button" className="btn" disabled={Boolean(serverData?.auditDiscrepancy)} onClick={() => window.print()}>
            {serverData?.auditDiscrepancy ? "🚫 Payout Print Blocked (Discrepancy)" : "🖨️ Print Settlement"}
          </button>
          {canAttemptLock ? (
            <button type="button" className="btn primary" disabled={busy} onClick={handleLock}>
              {busy ? "Locking..." : pendingOp ? "🔒 Retry Pending Lock" : "🔒 Confirm & Lock Settlement"}
            </button>
          ) : null}
          <button type="button" className="btn secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
