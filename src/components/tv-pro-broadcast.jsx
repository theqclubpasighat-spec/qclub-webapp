import React, { useEffect, useMemo, useState } from "react";
import { TvProfilesDisplay } from "./tv-profiles-display.jsx";
import { TournamentLiveDisplayPage } from "./snooker-tournament-display.jsx";
import { TournamentDrawCeremony } from "./tournament-draw-ceremony.jsx";
import { QCLUB_BUILD_VERSION } from "../generated/qclub-build-version";

const STATE_POLL_MS = 5000;
const VERSION_POLL_MS = 60000;
const IDLE_SLIDE_MS = 22000;

export function TvProBroadcastPage({ data, activeTournament }) {
  const [liveState, setLiveState] = useState(null);
  const [displayPayload, setDisplayPayload] = useState(null);
  const [idleSlide, setIdleSlide] = useState(0); // 0 = Intro Videos, 1 = Standings/Results/Stats

  useEffect(() => {
    let cancelled = false;
    async function pullState() {
      try {
        const res = await fetch("/api/snooker/v1/website/state", { cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (!cancelled && json?.state) setLiveState(json.state);
      } catch {}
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
    return tournaments.find((t) => t?.isCurrent) || activeTournament || tournaments[0] || null;
  }, [tournaments, activeTournament]);
  const tournamentId = tournament?.id || "";

  useEffect(() => {
    if (!tournamentId) return;
    let cancelled = false;
    async function pullDisplay() {
      try {
        const res = await fetch(`/api/snooker/v1/tournaments/display/${encodeURIComponent(tournamentId)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (!cancelled && json?.ok) setDisplayPayload(json);
      } catch {}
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
    channelMode === "draw"
      ? "draw"
      : channelMode === "videos"
        ? "videos"
        : channelMode === "scores"
          ? "scores"
          : hasLiveMatch
            ? "scores"
            : idleSlide === 0
              ? "videos"
              : "scores";

  if (resolvedView === "draw") {
    return <TournamentDrawCeremony data={effectiveData} admin={false} displayOnly />;
  }
  if (resolvedView === "videos") {
    return <TvProfilesDisplay data={effectiveData} />;
  }
  return <TournamentLiveDisplayPage data={effectiveData} />;
}

export default TvProBroadcastPage;
