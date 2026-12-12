import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import {
  generateGroupToKnockoutBracket,
  suggestAutoGroups,
} from "../lib/tournament-draw-helpers";

function playTone(freq, duration = 0.12, type = "sine", gainVal = 0.08) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = gainVal;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Ignore audio errors on restricted TV browsers
  }
}

export function TournamentDrawCeremony({
  data,
  admin = false,
  displayOnly = false,
}) {
  const params = useParams();
  const location = useLocation();
  const queryId = new URLSearchParams(location.search).get("id") || "";
  const tournaments = data?.tournaments || [];
  const [selectedTournamentId, setSelectedTournamentId] = useState(
    params.tournamentId || queryId || tournaments[0]?.id || "qclub_open_2026"
  );
  useEffect(() => {
    const nextId = params.tournamentId || queryId;
    if (nextId && nextId !== selectedTournamentId) setSelectedTournamentId(nextId);
  }, [params.tournamentId, queryId]);
  const tournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || tournaments[0] || { id: selectedTournamentId, name: "The Q Club Tournament" },
    [tournaments, selectedTournamentId]
  );

  const registeredPlayers = useMemo(() => {
    const all = data?.players || [];
    const ids = Array.isArray(tournament?.participantIds)
      ? tournament.participantIds
      : [];
    return ids
      .map((id) => all.find((p) => p.id === id))
      .filter(Boolean)
      .map((p) => ({
        id: p.id,
        name: p.name || "Player",
        photoUrl: p.photo || p.photoUrl || null,
        clubRegion: p.city || p.clubRegion || null,
        seedRank: p.seedRank || null,
        isSeeded: Boolean(p.isSeeded || p.seedRank),
        registrationStatus: "registered",
      }));
  }, [data?.players, tournament]);

  const [drawMode, setDrawMode] = useState("random");
  const [separateClubRegion, setSeparateClubRegion] = useState(true);
  const [groupCount, setGroupCount] = useState(2);
  const [qualifyPerGroup, setQualifyPerGroup] = useState(4);
  const [manualGroups, setManualGroups] = useState([]);
  const [allowUnequal, setAllowUnequal] = useState(true);

  const [session, setSession] = useState(null);
  const [revealedCount, setRevealedCount] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [redrawReason, setRedrawReason] = useState("");

  const canvasRef = useRef(null);
  const ballsRef = useRef([]);

  useEffect(() => {
    if (!registeredPlayers.length) return;
    try {
      const count = Math.max(1, Math.min(groupCount, registeredPlayers.length));
      setManualGroups(suggestAutoGroups({ playerCount: registeredPlayers.length, groupCount: count, minSize: 1 }));
    } catch {
      // Keep previous manual groups if count is temporarily invalid
    }
  }, [registeredPlayers.length, groupCount]);

  async function loadDrawSession() {
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(selectedTournamentId)}`, {
        cache: "no-store",
      });
      const payload = await res.json();
      if (payload?.ok && payload.session) {
        setSession(payload.session);
        if (displayOnly) {
          setRevealedCount(payload.session.drawOrder?.length || 0);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  useEffect(() => {
    loadDrawSession();
    if (!displayOnly) return;
    const timer = window.setInterval(loadDrawSession, 3000);
    return () => window.clearInterval(timer);
  }, [selectedTournamentId, displayOnly]);

  // Initialize virtual lottery bucket balls for remaining unrevealed players
  const remainingBalls = useMemo(() => {
    const order = session?.drawOrder || [];
    const revealedIds = new Set(order.slice(0, revealedCount).map((a) => a.playerId));
    const pool = order.length > 0 ? order : registeredPlayers.map((p) => ({ playerId: p.id, playerName: p.name, photoUrl: p.photoUrl }));
    return pool.filter((p) => !revealedIds.has(p.playerId));
  }, [session, revealedCount, registeredPlayers]);

  useEffect(() => {
    ballsRef.current = remainingBalls.map((p, idx) => ({
      ...p,
      x: 110 + ((idx * 47) % 240),
      y: 110 + ((idx * 37) % 190),
      vx: (idx % 2 === 0 ? 1 : -1) * (2.2 + (idx % 3)),
      vy: (idx % 3 === 0 ? -1 : 1) * (2.0 + (idx % 4)),
      r: 24,
    }));
  }, [remainingBalls]);

  // Canvas animation loop for the transparent lottery bucket
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let animId = 0;

    function tick() {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Draw transparent glass bucket
      const cx = w / 2;
      const cy = h / 2;
      const radius = Math.min(w, h) * 0.44;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(16, 42, 29, 0.45)";
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#d9b44a";
      ctx.stroke();

      const speedMult = isPlaying && !isPaused ? 1.8 : 0.45;
      for (const b of ballsRef.current) {
        b.x += b.vx * speedMult;
        b.y += b.vy * speedMult;

        const dx = b.x - cx;
        const dy = b.y - cy;
        const dist = Math.hypot(dx, dy);
        if (dist + b.r > radius - 4) {
          const nx = dx / (dist || 1);
          const ny = dy / (dist || 1);
          const dot = b.vx * nx + b.vy * ny;
          b.vx -= 2 * dot * nx;
          b.vy -= 2 * dot * ny;
          b.x = cx + nx * (radius - b.r - 5);
          b.y = cy + ny * (radius - b.r - 5);
        }

        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = "#163826";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#f2d16b";
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 12px Inter, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const label = String(b.playerName || "P").slice(0, 6).toUpperCase();
        ctx.fillText(label, b.x, b.y);
      }
      ctx.restore();
      animId = window.requestAnimationFrame(tick);
    }

    animId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(animId);
  }, [isPlaying, isPaused]);

  // Auto-advance reveal timer when ceremony is playing
  useEffect(() => {
    if (!isPlaying || isPaused || !session?.drawOrder) return;
    if (revealedCount >= session.drawOrder.length) {
      setIsPlaying(false);
      if (soundEnabled) playTone(880, 0.35, "triangle", 0.12);
      return;
    }
    const timer = window.setTimeout(() => {
      setRevealedCount((c) => c + 1);
      if (soundEnabled) playTone(523.25 + (revealedCount % 5) * 60, 0.14, "sine", 0.08);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [isPlaying, isPaused, revealedCount, session, soundEnabled]);

  function getAuthHeaders() {
    let token = "";
    try {
      token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    } catch {}
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    };
  }

  async function handleExecuteDraw() {
    setErrorMsg("");
    setStatusMsg("Generating cryptographically verified draw on server...");
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(selectedTournamentId)}/execute`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          participants: registeredPlayers,
          config: {
            drawMode,
            separateClubRegion,
            allowUnequal,
            groups: manualGroups,
          },
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || "Draw execution failed");
      setSession(payload.session);
      setRevealedCount(0);
      setIsPaused(false);
      setIsPlaying(true);
      setStatusMsg("Draw committed and saved. Ceremony reveal started!");
    } catch (err) {
      setErrorMsg(String(err.message || err));
      setStatusMsg("");
    }
  }

  async function handleLockDraw() {
    setErrorMsg("");
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(selectedTournamentId)}/lock`, {
        method: "POST",
        headers: getAuthHeaders(),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || "Lock failed");
      setSession(payload.session);
      setStatusMsg("Draw locked! Secret revealed for independent verification.");
    } catch (err) {
      setErrorMsg(String(err.message || err));
    }
  }

  async function handleRedraw() {
    setErrorMsg("");
    if (!redrawReason.trim()) {
      setErrorMsg("A written reason is required for an authorized redraw.");
      return;
    }
    try {
      const res = await fetch(`/api/snooker/v1/tournaments/draw/${encodeURIComponent(selectedTournamentId)}/redraw`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({
          confirm: true,
          reason: redrawReason.trim(),
          participants: registeredPlayers,
          config: { drawMode, separateClubRegion, allowUnequal, groups: manualGroups },
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || "Redraw failed");
      setSession(payload.session);
      setRevealedCount(0);
      setRedrawReason("");
      setIsPlaying(true);
      setStatusMsg(`Redraw v${payload.session.version} committed. Previous draw archived.`);
    } catch (err) {
      setErrorMsg(String(err.message || err));
    }
  }

  function downloadDrawCsv() {
    if (!session?.drawOrder) return;
    const rows = [
      ["DrawPosition", "PlayerID", "PlayerName", "Group", "Slot", "SeedRank"].join(","),
      ...session.drawOrder.map((a) =>
        [a.drawPosition, a.playerId, `"${String(a.playerName).replace(/"/g, '""')}"`, `"${a.groupName}"`, a.slotIndex, a.seedRank || ""].join(",")
      ),
    ];
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selectedTournamentId}_draw_v${session.version || 1}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const latestRevealed = session?.drawOrder?.[revealedCount - 1] || null;
  const revealedAllocations = (session?.drawOrder || []).slice(0, revealedCount);

  return (
    <main style={{ minHeight: "100vh", background: "#06120c", color: "#f7fbf8", padding: "24px", fontFamily: "Inter, system-ui, sans-serif" }}>
      <div style={{ maxWidth: 1320, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16, borderBottom: "1px solid #294735", paddingBottom: 16 }}>
          <div>
            <div style={{ color: "#d9b44a", fontWeight: 800, letterSpacing: 1.5, fontSize: 13 }}>THE Q CLUB PASIGHAT • OFFICIAL DRAW OF LOTS</div>
            <h1 style={{ margin: "4px 0 0", fontSize: "clamp(24px, 3vw, 38px)" }}>{tournament?.name || "Tournament Draw"}</h1>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button className="btn" onClick={() => setSoundEnabled((v) => !v)}>
              {soundEnabled ? "🔊 Sound On" : "🔇 Muted"}
            </button>
            <button className="btn" onClick={() => window.print()}>🖨️ Print Draw Sheet</button>
            {session?.drawOrder?.length ? <button className="btn" onClick={downloadDrawCsv}>⬇️ Export CSV</button> : null}
          </div>
        </header>

        {!displayOnly && admin ? (
          <section style={{ marginTop: 18, padding: 18, borderRadius: 14, border: "1px solid #294735", background: "#0a1d14" }}>
            <h2 style={{ marginTop: 0, fontSize: 18 }}>Operator Controls ({registeredPlayers.length} Registered Players)</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
              <label>
                <div>Draw Mode</div>
                <select value={drawMode} onChange={(e) => setDrawMode(e.target.value)} style={{ width: "100%", padding: 8 }}>
                  <option value="random">Completely Random</option>
                  <option value="seeded">Seeded Draw</option>
                  <option value="separated_seed">Separated Seeds</option>
                  <option value="knockout">Knockout Bracket</option>
                </select>
              </label>
              <label>
                <div>Number of Groups</div>
                <input type="number" min={1} max={Math.max(1, registeredPlayers.length)} value={groupCount} onChange={(e) => setGroupCount(Number(e.target.value) || 1)} style={{ width: "100%", padding: 8 }} />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, paddingTop: 22 }}>
                <input type="checkbox" checked={separateClubRegion} onChange={(e) => setSeparateClubRegion(e.target.checked)} />
                <span>Separate Clubs/Regions</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, paddingTop: 22 }}>
                <input type="checkbox" checked={allowUnequal} onChange={(e) => setAllowUnequal(e.target.checked)} />
                <span>Allow Unequal Capacities</span>
              </label>
            </div>

            {drawMode !== "knockout" && manualGroups.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
                {manualGroups.map((g, idx) => (
                  <div key={idx} style={{ padding: "8px 12px", borderRadius: 10, border: "1px solid #355943", background: "#0e261a" }}>
                    <input
                      value={g.name}
                      onChange={(e) => setManualGroups((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                      style={{ width: 95, marginRight: 6 }}
                    />
                    <input
                      type="number"
                      min={1}
                      value={g.capacity}
                      onChange={(e) => setManualGroups((prev) => prev.map((x, i) => (i === idx ? { ...x, capacity: Number(e.target.value) || 1 } : x)))}
                      style={{ width: 54 }}
                    />
                  </div>
                ))}
              </div>
            ) : null}

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
              <button className="btn" onClick={handleExecuteDraw}>🎲 Start Cryptographic Draw</button>
              <button className="btn" onClick={() => setIsPaused((p) => !p)} disabled={!isPlaying}>
                {isPaused ? "▶️ Resume Animation" : "⏸️ Pause Animation"}
              </button>
              <button className="btn" onClick={() => setRevealedCount((c) => Math.min((session?.drawOrder?.length || 0), c + 1))} disabled={!session?.drawOrder}>
                ⏭️ Draw Next Player
              </button>
              <button className="btn" onClick={() => { setRevealedCount(0); setIsPaused(false); setIsPlaying(true); }} disabled={!session?.drawOrder}>
                🔁 Replay Presentation
              </button>
              <button className="btn" onClick={handleLockDraw} disabled={!session || session.status === "locked"}>
                🔒 Lock Draw & Reveal Proof
              </button>
            </div>

            {session ? (
              <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  placeholder="Required reason for authorized redraw..."
                  value={redrawReason}
                  onChange={(e) => setRedrawReason(e.target.value)}
                  style={{ flex: "1 1 260px", padding: 8 }}
                />
                <button className="btn" onClick={handleRedraw}>♻️ Authorized Redraw</button>
              </div>
            ) : null}

            {statusMsg ? <div style={{ marginTop: 10, color: "#7df0ad", fontWeight: 700 }}>{statusMsg}</div> : null}
            {errorMsg ? <div style={{ marginTop: 10, color: "#ff8c8c", fontWeight: 700 }}>{errorMsg}</div> : null}
          </section>
        ) : null}

        <section style={{ display: "grid", gridTemplateColumns: "minmax(320px, 440px) 1fr", gap: 24, marginTop: 24, alignItems: "start" }}>
          <div style={{ borderRadius: 18, border: "1px solid #294735", background: "#0a1d14", padding: 18, textAlign: "center" }}>
            <div style={{ fontWeight: 800, color: "#d9b44a", marginBottom: 8 }}>
              VIRTUAL DRAW BUCKET • {remainingBalls.length} REMAINING
            </div>
            <canvas ref={canvasRef} width={380} height={380} style={{ width: "100%", maxWidth: 380, height: "auto" }} />
            {latestRevealed ? (
              <div style={{ marginTop: 14, padding: 14, borderRadius: 14, background: "#143524", border: "2px solid #d9b44a" }}>
                <div style={{ fontSize: 12, color: "#d9b44a", fontWeight: 800 }}>DRAW #{latestRevealed.drawPosition} REVEALED</div>
                <div style={{ fontSize: 26, fontWeight: 950, marginTop: 4 }}>{latestRevealed.playerName}</div>
                <div style={{ fontSize: 16, color: "#7df0ad", fontWeight: 800, marginTop: 4 }}>
                  Assigned to {latestRevealed.groupName} (Slot {latestRevealed.slotIndex})
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 14, color: "#9fb3a6" }}>Waiting for draw reveal…</div>
            )}
            {session?.commitmentHash ? (
              <div style={{ marginTop: 12, fontSize: 11, color: "#9fb3a6", wordBreak: "break-all" }}>
                Commitment SHA-256: <code>{session.commitmentHash}</code>
              </div>
            ) : null}
          </div>

          <div style={{ display: "grid", gap: 18 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
              {(session?.groups || manualGroups).map((g) => {
                const members = revealedAllocations.filter((a) => a.groupName === g.name);
                return (
                  <div key={g.name} style={{ borderRadius: 14, border: "1px solid #294735", background: "#0a1d14", padding: 16 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #294735", paddingBottom: 8 }}>
                      <strong style={{ fontSize: 18, color: "#d9b44a" }}>{g.name}</strong>
                      <span style={{ fontSize: 12, color: "#9fb3a6" }}>{members.length} / {g.capacity}</span>
                    </div>
                    <ol style={{ margin: "10px 0 0", paddingLeft: 20, lineHeight: 1.8 }}>
                      {members.map((m) => (
                        <li key={m.playerId} style={{ fontWeight: 700 }}>
                          {m.playerName} {m.seedRank ? <span style={{ color: "#d9b44a" }}>(Seed #{m.seedRank})</span> : null}
                        </li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </div>

            {session?.fixtures?.length > 0 && revealedCount >= (session?.drawOrder?.length || 0) ? (
              <div style={{ borderRadius: 14, border: "1px solid #294735", background: "#0a1d14", padding: 18 }}>
                <h2 style={{ margin: "0 0 12px", fontSize: 18, color: "#d9b44a" }}>
                  Group Stage — Round-Robin Match Draw
                </h2>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 14 }}>
                  {(session.groups || []).map((g) => {
                    const nameById = new Map((session.drawOrder || []).map((a) => [a.playerId, a.playerName]));
                    const gFixtures = (session.fixtures || []).filter((f) => f.groupName === g.name);
                    if (gFixtures.length === 0) return null;
                    return (
                      <div key={g.name} style={{ borderRadius: 10, border: "1px solid #355943", background: "#0e261a", padding: 12 }}>
                        <div style={{ fontWeight: 800, color: "#7df0ad", marginBottom: 8 }}>{g.name} Matches</div>
                        <div style={{ display: "grid", gap: 6, fontSize: 13 }}>
                          {gFixtures.map((f, idx) => {
                            const p1 = f.player1Id ? nameById.get(f.player1Id) || f.player1Id : "BYE";
                            const p2 = f.player2Id ? nameById.get(f.player2Id) || f.player2Id : "BYE";
                            return (
                              <div key={idx} style={{ display: "flex", justifyContent: "space-between", padding: "6px 8px", borderRadius: 6, background: "#07170f" }}>
                                <span style={{ color: "#9fb3a6" }}>R{f.roundNumber} M{f.matchNumber}</span>
                                <strong style={{ color: f.isBye ? "#9fb3a6" : "#fff" }}>
                                  {f.isBye ? `${p1 === "BYE" ? p2 : p1} (BYE)` : `${p1} vs ${p2}`}
                                </strong>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {session.drawMode !== "knockout" ? (
                  <div style={{ marginTop: 18, borderTop: "1px solid #294735", paddingTop: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
                      <h2 style={{ margin: 0, fontSize: 18, color: "#d9b44a" }}>
                        Knockout Progression (Quarterfinals → Semifinals → Final)
                      </h2>
                      {!displayOnly ? (
                        <select
                          value={qualifyPerGroup}
                          onChange={(e) => setQualifyPerGroup(Number(e.target.value) || 2)}
                          style={{ padding: "6px 10px" }}
                        >
                          <option value={2}>Top 2 per group → Semifinals</option>
                          <option value={4}>Top 4 per group → Quarterfinals</option>
                        </select>
                      ) : null}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
                      {generateGroupToKnockoutBracket({ groups: session.groups, qualifyPerGroup }).map((r) => (
                        <div key={r.stage} style={{ borderRadius: 10, border: "1px solid #355943", background: "#0e261a", padding: 12 }}>
                          <div style={{ fontWeight: 800, color: "#7df0ad", marginBottom: 8 }}>{r.stage}</div>
                          <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
                            {r.matches.map((m) => (
                              <div key={m.matchLabel} style={{ padding: "8px 10px", borderRadius: 8, background: "#07170f" }}>
                                <div style={{ fontSize: 11, color: "#d9b44a", fontWeight: 700 }}>{m.matchLabel}</div>
                                <div style={{ fontWeight: 800, marginTop: 2 }}>{m.p1} vs {m.p2}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </main>
  );
}
