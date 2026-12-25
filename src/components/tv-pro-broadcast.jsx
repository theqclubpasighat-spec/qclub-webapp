import React, { useEffect, useMemo, useState } from "react";
import { TvProfilesDisplay } from "./tv-profiles-display.jsx";
import { TournamentLiveDisplayPage } from "./snooker-tournament-display.jsx";
import { TournamentDrawCeremony } from "./tournament-draw-ceremony.jsx";
import { QCLUB_BUILD_VERSION } from "../generated/qclub-build-version";

const STATE_POLL_MS = 5000;
const VERSION_POLL_MS = 60000;
const IDLE_SLIDE_MS = 22000;

function TvBroadcastStateBanner({ title, subtitle, badge, tournament, children }) {
  return (
    <main
      style={{
        minHeight: "100vh",
        background: "radial-gradient(circle at top, #123623 0%, #05100a 72%)",
        color: "#f6f2e8",
        padding: "36px 48px",
        fontFamily: "Inter, system-ui, sans-serif",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "2px solid #d9b44a", paddingBottom: 16 }}>
        <div>
          <div style={{ fontSize: 14, letterSpacing: "0.18em", color: "#d9b44a", fontWeight: 900 }}>
            THE Q CLUB PASIGHAT • CHAMPIONSHIP BROADCAST
          </div>
          <h1 style={{ margin: "6px 0 0", fontSize: 40, fontWeight: 950 }}>{tournament?.name || "Q Club Snooker Championship"}</h1>
        </div>
        <span style={{ padding: "10px 18px", borderRadius: 999, background: "#184d31", border: "1px solid #d9b44a", color: "#fde68a", fontWeight: 900, fontSize: 15 }}>
          {badge}
        </span>
      </header>

      <section style={{ margin: "28px 0", flex: 1, display: "flex", flexDirection: "column", justifyContent: "center" }}>
        <h2 style={{ fontSize: 32, margin: "0 0 8px", color: "#fde68a" }}>{title}</h2>
        {subtitle ? <p style={{ fontSize: 18, color: "#c2d4c8", margin: "0 0 24px" }}>{subtitle}</p> : null}
        {children}
      </section>

      <footer style={{ display: "flex", justifyContent: "space-between", color: "#9fb3a6", fontSize: 14, borderTop: "1px solid #294735", paddingTop: 12 }}>
        <span>Table 1: Liberwin 12×6 • Table 2: Wiraka 777 12×6</span>
        <span>theqclubpasighat.com</span>
      </footer>
    </main>
  );
}

export function TvProBroadcastPage({ data, activeTournament }) {
  const [liveState, setLiveState] = useState(null);
  const [displayPayload, setDisplayPayload] = useState(null);
  const [connStatus, setConnStatus] = useState("connected");
  const [idleSlide, setIdleSlide] = useState(0); // 0 = Intro Videos, 1 = Standings/Results/Stats

  useEffect(() => {
    let cancelled = false;
    async function pullState() {
      try {
        const res = await fetch("/api/snooker/v1/website/state", { cache: "no-store" });
        if (!res.ok) throw new Error("STATE_HTTP_" + res.status);
        const json = await res.json().catch(() => null);
        if (!cancelled && json?.state) {
          setLiveState(json.state);
          setConnStatus("connected");
        }
      } catch {
        if (!cancelled) setConnStatus("reconnecting");
      }
    }
    pullState();
    const t = window.setInterval(pullState, STATE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, []);

  const effectiveData = liveState || data || {};
  const tournaments = effectiveData.tournaments || [];
  const tournament = useMemo(() => {
    const remoteTid = String(effectiveData.tvTournamentId || "").trim();
    if (remoteTid) {
      const found = tournaments.find((t) => t?.id === remoteTid);
      if (found) return found;
    }
    return tournaments.find((t) => t?.isCurrent) || activeTournament || tournaments[0] || null;
  }, [tournaments, activeTournament, effectiveData.tvTournamentId]);
  const tournamentId = tournament?.id || "";

  useEffect(() => {
    if (!tournamentId) return;
    let cancelled = false;
    async function pullDisplay() {
      try {
        const res = await fetch(`/api/snooker/v1/tournaments/display/${encodeURIComponent(tournamentId)}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("DISP_HTTP_" + res.status);
        const json = await res.json().catch(() => null);
        if (!cancelled && json?.ok) {
          setDisplayPayload(json);
          setConnStatus("connected");
        }
      } catch {
        if (!cancelled) setConnStatus("reconnecting");
      }
    }
    pullDisplay();
    const t = window.setInterval(pullDisplay, STATE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [tournamentId]);

  useEffect(() => {
    const t = window.setInterval(async () => {
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (json?.version && json.version !== QCLUB_BUILD_VERSION) {
          window.location.reload();
        }
      } catch {}
    }, VERSION_POLL_MS);
    return () => window.clearInterval(t);
  }, []);

  const hasLiveMatch = (displayPayload?.liveMatches || []).length > 0;
  const channelMode = String(effectiveData.tvChannelMode || "auto").toLowerCase();

  useEffect(() => {
    if (channelMode !== "auto" || hasLiveMatch) return;
    const t = window.setInterval(() => {
      setIdleSlide((s) => (s + 1) % 2);
    }, IDLE_SLIDE_MS);
    return () => window.clearInterval(t);
  }, [channelMode, hasLiveMatch]);

  const resolvedView =
    channelMode === "draw" || channelMode === "draw_ceremony"
      ? "draw"
      : channelMode === "videos" || channelMode === "tv_profiles"
        ? "videos"
        : channelMode === "welcome" ||
            channelMode === "registration" ||
            channelMode === "waiting_for_draw" ||
            channelMode === "knockout_bracket" ||
            channelMode === "winner_presentation"
          ? channelMode
          : channelMode === "scores" ||
              channelMode === "live_scores" ||
              channelMode === "fixtures" ||
              channelMode === "leaderboard" ||
              channelMode === "match_results"
            ? "scores"
            : hasLiveMatch
              ? "scores"
              : idleSlide === 0
                ? "videos"
                : "scores";

  const statusPill = (
    <div
      style={{
        position: "fixed",
        bottom: 10,
        right: 14,
        zIndex: 999,
        padding: "4px 10px",
        borderRadius: 999,
        background: connStatus === "connected" ? "rgba(10, 29, 20, 0.78)" : "rgba(127, 29, 29, 0.9)",
        border: "1px solid rgba(217, 180, 74, 0.45)",
        color: connStatus === "connected" ? "#7df0ad" : "#fecaca",
        fontSize: 11,
        fontWeight: 800,
        pointerEvents: "none",
      }}
    >
      {connStatus === "connected" ? "● LIVE SYNC" : "⟳ RECONNECTING"}
    </div>
  );

  if (resolvedView === "draw") {
    return (
      <>
        <TournamentDrawCeremony data={effectiveData} admin={false} displayOnly />
        {statusPill}
      </>
    );
  }
  if (resolvedView === "videos") {
    return (
      <>
        <TvProfilesDisplay data={effectiveData} />
        {statusPill}
      </>
    );
  }
  if (resolvedView === "welcome" || resolvedView === "registration" || resolvedView === "waiting_for_draw") {
    const regCount = Array.isArray(tournament?.registrations)
      ? tournament.registrations.filter((r) => !r?.withdrawn).length
      : Array.isArray(tournament?.participantIds)
        ? tournament.participantIds.length
        : 0;
    return (
      <>
        <TvBroadcastStateBanner
          tournament={tournament}
          badge={
            resolvedView === "welcome"
              ? "WELCOME"
              : resolvedView === "registration"
                ? "REGISTRATION OPEN"
                : "WAITING FOR DRAW"
          }
          title={
            resolvedView === "welcome"
              ? "Welcome to The Q Club Pasighat"
              : resolvedView === "registration"
                ? "Player Registration Open"
                : "Draw of Lots Starting Shortly"
          }
          subtitle={
            resolvedView === "welcome"
              ? `${tournament?.reds || 15}-Red Snooker • ${tournament?.format === "knockout" ? "Single Elimination Knockout" : "Championship Format"}`
              : `${regCount} Registered Player${regCount === 1 ? "" : "s"} • Entry Fee ₹${tournament?.entryFee ?? 3000}`
          }
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16 }}>
            <div style={{ padding: 20, borderRadius: 14, background: "#0a1d14", border: "1px solid #294735" }}>
              <div style={{ color: "#9fb3a6", fontSize: 13 }}>REGISTERED</div>
              <div style={{ fontSize: 38, fontWeight: 950, color: "#fde68a" }}>{regCount}</div>
            </div>
            <div style={{ padding: 20, borderRadius: 14, background: "#0a1d14", border: "1px solid #294735" }}>
              <div style={{ color: "#9fb3a6", fontSize: 13 }}>TABLES</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>T1 Liberwin • T2 Wiraka 777</div>
            </div>
          </div>
        </TvBroadcastStateBanner>
        {statusPill}
      </>
    );
  }
  if (resolvedView === "knockout_bracket") {
    const fixtures = (displayPayload?.draw?.fixtures || []).filter((f) => !f.isBye);
    const byRound = new Map();
    for (const f of fixtures) {
      const r = Number(f.roundNumber || 1);
      if (!byRound.has(r)) byRound.set(r, []);
      byRound.get(r).push(f);
    }
    const nameMap = new Map((displayPayload?.leaderboard || []).map((p) => [p.playerId, p.playerName]));
    return (
      <>
        <TvBroadcastStateBanner
          tournament={tournament}
          badge="KNOCKOUT BRACKET"
          title="Live Knockout Progression"
          subtitle="Winners automatically advance to the next round"
        >
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(1, byRound.size)}, minmax(220px, 1fr))`, gap: 16 }}>
            {[...byRound.entries()].sort((a, b) => a[0] - b[0]).map(([roundNo, list]) => (
              <div key={roundNo} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 14, fontWeight: 900, color: "#d9b44a", textTransform: "uppercase" }}>
                  {list[0]?.stage?.replace(/_/g, " ") || `Round ${roundNo}`}
                </div>
                {list.map((f) => (
                  <div key={f.id} style={{ padding: 12, borderRadius: 10, background: "#0a1d14", border: f.status === "completed" ? "1px solid #d9b44a" : "1px solid #294735" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: f.winnerId === f.player1Id ? 900 : 600 }}>
                      <span>{nameMap.get(f.player1Id) || f.player1Id || "TBD"}</span>
                      <span>{f.score1 ?? 0}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: f.winnerId === f.player2Id ? 900 : 600, marginTop: 4 }}>
                      <span>{nameMap.get(f.player2Id) || f.player2Id || "TBD"}</span>
                      <span>{f.score2 ?? 0}</span>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </TvBroadcastStateBanner>
        {statusPill}
      </>
    );
  }
  if (resolvedView === "winner_presentation") {
    const finalFix = (displayPayload?.draw?.fixtures || []).find((f) => f.stage === "final" && f.status === "completed");
    const nameMap = new Map((displayPayload?.leaderboard || []).map((p) => [p.playerId, p.playerName]));
    const championName = finalFix?.winnerId ? nameMap.get(finalFix.winnerId) || finalFix.winnerId : displayPayload?.leaderboard?.[0]?.playerName || "TBD";
    const hb = displayPayload?.breakRecords;
    return (
      <>
        <TvBroadcastStateBanner
          tournament={tournament}
          badge="PRIZE PRESENTATION"
          title="Championship Roll of Honour"
          subtitle="Congratulations to all participants at The Q Club Pasighat"
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 20 }}>
            <div style={{ padding: 28, borderRadius: 16, background: "#143824", border: "2px solid #d9b44a" }}>
              <div style={{ fontSize: 14, color: "#fde68a", fontWeight: 900 }}>👑 TOURNAMENT CHAMPION</div>
              <div style={{ fontSize: 42, fontWeight: 950, marginTop: 8 }}>{championName}</div>
            </div>
            <div style={{ padding: 28, borderRadius: 16, background: "#0a1d14", border: "1px solid #294735" }}>
              <div style={{ fontSize: 14, color: "#7df0ad", fontWeight: 900 }}>🔥 HIGHEST BREAK</div>
              <div style={{ fontSize: 42, fontWeight: 950, marginTop: 8 }}>
                {hb?.highestScore || 0} {hb?.highestPlayerName ? `— ${hb.highestPlayerName}` : ""}
              </div>
            </div>
          </div>
        </TvBroadcastStateBanner>
        {statusPill}
      </>
    );
  }

  return (
    <>
      <TournamentLiveDisplayPage data={effectiveData} />
      {statusPill}
    </>
  );
}

export default TvProBroadcastPage;
