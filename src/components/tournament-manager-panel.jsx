import React, { useMemo, useState } from "react";
import {
  calculateTournamentSettlement,
  createLockedSettlementSnapshot,
} from "../lib/tournament-finance.js";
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

export function TournamentSettlementModal({ tournament, fixtures = [], onLockSettlement, onClose }) {
  const settlement = useMemo(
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

  const history = Array.isArray(tournament?.settlementHistory) ? tournament.settlementHistory : [];
  const isLocked = history.some((h) => h?.status === "locked");

  function handleLock() {
    if (typeof onLockSettlement !== "function") return;
    if (!confirm("Confirm and lock this tournament financial settlement? Locked settlements are preserved in audit history.")) return;
    const snapshot = createLockedSettlementSnapshot({
      tournament,
      registrations: tournament?.registrations || [],
      paymentEvents: tournament?.paymentEvents || [],
      refundEvents: tournament?.refundEvents || [],
      fixtures,
      adjustments: tournament?.financialAdjustments || [],
      actor: "admin",
    });
    onLockSettlement(snapshot);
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
      <div className="card" style={{ width: "100%", maxWidth: 660, maxHeight: "90vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Financial Settlement • {tournament?.name}</h2>
          <button type="button" className="btn secondary" onClick={onClose}>✕</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, fontSize: 14 }}>
          <div>Paid Participants: <strong>{settlement.paidParticipants}</strong></div>
          <div>Unpaid Participants: <strong>{settlement.unpaidParticipants}</strong></div>
          <div>Cash Collected: <strong>₹{settlement.cashCollected}</strong></div>
          <div>UPI / Cashfree: <strong>₹{settlement.upiCollected + settlement.cashfreeCollected}</strong></div>
          <div>Gross Collection: <strong>₹{settlement.grossCollection}</strong></div>
          <div>Refunds: <strong>₹{settlement.refundsTotal}</strong></div>
          <div>Confirmed Net Collection: <strong>₹{settlement.confirmedNetCollection}</strong></div>
          <div>Chargeable {settlement.tableChargeUnit === "per_match" ? "Matches" : "Frames"}: <strong>{settlement.chargeableUnits}</strong></div>
          <div>Table Revenue (@ ₹{settlement.tableChargeRate}): <strong>₹{settlement.tableRevenue}</strong></div>
          <div>Distributable Prize Pool: <strong style={{ color: "#fde68a" }}>₹{settlement.distributablePrizePool}</strong></div>
          <div>Winner ({settlement.winnerPct}%) / Runner-Up ({settlement.runnerUpPct}%): <strong>₹{settlement.winnerPrize} / ₹{settlement.runnerUpPrize}</strong></div>
          <div>Rounding Remainder: <strong>₹{settlement.roundingRemainder}</strong></div>
        </div>
        {settlement.negativeCollectionAnomaly || settlement.negativePrizeBlocked ? (
          <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: "#7f1d1d", color: "#fff" }}>
            ⚠️ Prize payout blocked: {settlement.negativeCollectionAnomaly ? "Refunds exceed gross collections." : "Table charges & deductions exceed confirmed collections."}
          </div>
        ) : null}
        {history.length > 0 ? (
          <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid #294735", fontSize: 12 }}>
            <strong>Settlement History ({history.length}):</strong>
            {history.map((h) => (
              <div key={h.settlementId} className="muted" style={{ marginTop: 4 }}>
                {h.settlementId} • {h.status?.toUpperCase()} • {h.lockedAt} • Net ₹{h.summary?.confirmedNetCollection} • Pool ₹{h.summary?.distributablePrizePool}
              </div>
            ))}
          </div>
        ) : null}
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 16, gap: 10 }}>
          <button type="button" className="btn" onClick={() => window.print()}>🖨️ Print Settlement</button>
          {typeof onLockSettlement === "function" && !isLocked && !settlement.negativeCollectionAnomaly && !settlement.negativePrizeBlocked ? (
            <button type="button" className="btn primary" onClick={handleLock}>🔒 Confirm & Lock Settlement</button>
          ) : null}
          <button type="button" className="btn secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
