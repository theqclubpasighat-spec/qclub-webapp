import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { normalizePlayerGames, tournamentDisplay } from "../lib/qclub-utils";

const STATE_POLL_MS = 30000;
const DEFAULT_PHOTO_SECONDS = 9;
const MIN_VIDEO_SECONDS = 9;
const MAX_VIDEO_SECONDS = 28;

function isAnimatedImageUrl(url = "") {
  return /\.(gif|webp)(\?|$)/i.test(String(url || "").trim());
}

function getInitials(name = "") {
  return String(name || "P")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase() || "Q";
}

function formatClock(date) {
  try {
    return date.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return "";
  }
}

function formatGroupLabel(group) {
  const g = String(group || "").trim().toUpperCase();
  if (g === "A") return "Group A • Elite";
  if (g === "B") return "Group B • Competitive";
  if (g === "C") return "Group C • Rising";
  return g ? `Group ${g}` : "";
}

function buildProfileRoster({ players = [], tournament = null, scope = "smart" }) {
  const allPlayers = Array.isArray(players) ? players.filter((p) => p && (p.name || p.id)) : [];
  const participantSet = new Set(
    Array.isArray(tournament?.participantIds) ? tournament.participantIds.filter(Boolean) : []
  );

  const enriched = allPlayers.map((p) => {
    const videoUrl = String(p.videoUrl || p.video || "").trim();
    const photoUrl = String(p.photo || p.photoUrl || "").trim();
    const inTournament = participantSet.has(p.id);
    const hasVideo = Boolean(videoUrl);
    const hasPhoto = Boolean(photoUrl);
    return {
      ...p,
      videoUrl,
      photoUrl,
      inTournament,
      hasVideo,
      hasPhoto,
      hasMedia: hasVideo || hasPhoto,
    };
  });

  let pool = enriched;
  if (scope === "tournament" && participantSet.size > 0) {
    pool = enriched.filter((p) => p.inTournament);
  } else if (scope === "videos") {
    const withVideos = enriched.filter((p) => p.hasVideo);
    pool = withVideos.length > 0 ? withVideos : enriched.filter((p) => p.hasMedia);
  } else if (scope !== "all") {
    const withMedia = enriched.filter((p) => p.hasMedia);
    pool = withMedia.length > 0 ? withMedia : enriched;
  }

  return [...pool].sort((a, b) => {
    // Prioritize active tournament contenders first when a tournament exists
    if (a.inTournament !== b.inTournament) return a.inTournament ? -1 : 1;
    // Then players with intro videos
    if (a.hasVideo !== b.hasVideo) return a.hasVideo ? -1 : 1;
    // Then players with profile photos
    if (a.hasPhoto !== b.hasPhoto) return a.hasPhoto ? -1 : 1;
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function SmallAvatar({ player, size = 44 }) {
  if (player?.photoUrl) {
    return (
      <img
        src={player.photoUrl}
        alt={player.name || "Player"}
        style={{
          width: size,
          height: size,
          borderRadius: 12,
          objectFit: "cover",
          objectPosition: "center 18%",
          border: "1px solid rgba(217,180,74,0.45)",
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        background: "linear-gradient(135deg, #173d29, #0a1f14)",
        border: "1px solid rgba(217,180,74,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontWeight: 900,
        fontSize: Math.max(13, Math.round(size * 0.36)),
        color: "#f5dc86",
        flexShrink: 0,
      }}
    >
      {getInitials(player?.name)}
    </div>
  );
}

export function TvProfilesDisplay({ data, activeTournament }) {
  const location = useLocation();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);

  const queryTournamentId = params.get("id") || "";
  const scope = (params.get("scope") || (queryTournamentId ? "tournament" : "smart")).toLowerCase();
  const configuredSeconds = Math.max(
    4,
    Math.min(60, Number(params.get("seconds")) || DEFAULT_PHOTO_SECONDS)
  );
  const initialMuted = params.get("sound") === "1" ? false : true;

  const [liveState, setLiveState] = useState(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(initialMuted);
  const [videoFailed, setVideoFailed] = useState(false);
  const [progress, setProgress] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [controlsVisible, setControlsVisible] = useState(false);

  const videoRef = useRef(null);
  const slideStartedAtRef = useRef(Date.now());
  const targetDurationMsRef = useRef(configuredSeconds * 1000);
  const hideControlsTimerRef = useRef(null);

  // Live clock for broadcast top bar
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  // Poll public state every 30s so newly uploaded intro videos/photos appear on the TV automatically
  useEffect(() => {
    let cancelled = false;
    async function pull() {
      try {
        const res = await fetch("/api/snooker/v1/website/state", { cache: "no-store" });
        if (!res.ok) return;
        const payload = await res.json().catch(() => null);
        if (!cancelled && payload?.state) {
          setLiveState(payload.state);
        }
      } catch {
        // Keep current roster cleanly on transient Wi-Fi drop
      }
    }
    pull();
    const timer = window.setInterval(pull, STATE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const effectiveData = liveState || data || {};
  const tournaments = effectiveData.tournaments || [];
  const selectedTournament = useMemo(() => {
    if (queryTournamentId) {
      const match = tournaments.find((t) => t.id === queryTournamentId);
      if (match) return match;
    }
    return (
      tournaments.find((t) => t?.isCurrent) ||
      activeTournament ||
      tournaments[0] ||
      null
    );
  }, [tournaments, queryTournamentId, activeTournament]);

  const roster = useMemo(
    () =>
      buildProfileRoster({
        players: effectiveData.players || [],
        tournament: selectedTournament,
        scope,
      }),
    [effectiveData.players, selectedTournament, scope]
  );

  const safeIndex = roster.length ? activeIndex % roster.length : 0;
  const activePlayer = roster[safeIndex] || null;
  const hasRealVideo =
    Boolean(activePlayer?.videoUrl) &&
    !isAnimatedImageUrl(activePlayer.videoUrl) &&
    !videoFailed;

  const goNext = useCallback(() => {
    if (roster.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % roster.length);
  }, [roster.length]);

  const goPrev = useCallback(() => {
    if (roster.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + roster.length) % roster.length);
  }, [roster.length]);

  // Reset per-slide timers and video fallback whenever active player changes
  useEffect(() => {
    setVideoFailed(false);
    setProgress(0);
    slideStartedAtRef.current = Date.now();
    targetDurationMsRef.current =
      (activePlayer?.hasVideo ? Math.max(configuredSeconds, MIN_VIDEO_SECONDS) : configuredSeconds) *
      1000;
  }, [activePlayer?.id, activePlayer?.videoUrl, activePlayer?.hasVideo, configuredSeconds]);

  // Ensure video plays reliably on Google TV / Fully Kiosk (auto-fallback to muted if unmuted autoplay blocked)
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !hasRealVideo) return;
    el.muted = muted;
    if (paused) {
      el.pause();
      return;
    }
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        if (!el.muted) {
          el.muted = true;
          setMuted(true);
          el.play().catch(() => {});
        }
      });
    }
  }, [hasRealVideo, activePlayer?.id, activePlayer?.videoUrl, paused, muted]);

  // Smooth progress ticker + automatic slide advance
  useEffect(() => {
    if (paused || roster.length <= 1) return;

    const interval = window.setInterval(() => {
      const elapsed = Date.now() - slideStartedAtRef.current;
      const target = targetDurationMsRef.current || configuredSeconds * 1000;
      const pct = Math.min(100, (elapsed / target) * 100);
      setProgress(pct);
      if (elapsed >= target) {
        goNext();
      }
    }, 120);

    return () => window.clearInterval(interval);
  }, [paused, roster.length, configuredSeconds, goNext, safeIndex]);

  // Keyboard & TV remote D-pad controls
  useEffect(() => {
    function revealControls() {
      setControlsVisible(true);
      if (hideControlsTimerRef.current) window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = window.setTimeout(() => setControlsVisible(false), 4000);
    }

    function onKeyDown(e) {
      revealControls();
      if (e.key === "ArrowRight" || e.key === "MediaTrackNext") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft" || e.key === "MediaTrackPrevious") {
        e.preventDefault();
        goPrev();
      } else if (e.key === " " || e.key === "Enter" || e.key === "MediaPlayPause") {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMuted((m) => !m);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousemove", revealControls);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousemove", revealControls);
      if (hideControlsTimerRef.current) window.clearTimeout(hideControlsTimerRef.current);
    };
  }, [goNext, goPrev]);

  const upNext = useMemo(() => {
    if (roster.length <= 1) return [];
    const count = Math.min(5, roster.length - 1);
    const items = [];
    for (let i = 1; i <= count; i++) {
      items.push(roster[(safeIndex + i) % roster.length]);
    }
    return items;
  }, [roster, safeIndex]);

  const clubName = effectiveData.club?.name || "THE Q CLUB PASIGHAT";
  const videoCount = roster.filter((p) => p.hasVideo).length;
  const photoCount = roster.filter((p) => !p.hasVideo && p.hasPhoto).length;

  const games = activePlayer ? normalizePlayerGames(activePlayer.games) : [];
  const snookerWins = Number(activePlayer?.snookerWins || 0);
  const snookerLosses = Number(activePlayer?.snookerLosses || 0);
  const poolWins = Number(activePlayer?.poolWins || 0);
  const poolLosses = Number(activePlayer?.poolLosses || 0);
  const bestBreak = Number(activePlayer?.bestBreak || 0);
  const groupLabel = formatGroupLabel(activePlayer?.group);
  const cityLabel = String(activePlayer?.city || activePlayer?.location || "Pasighat").trim();

  function handleVideoMetadata(e) {
    const dur = Number(e.currentTarget?.duration || 0);
    if (!Number.isFinite(dur) || dur <= 0) return;
    // If the intro clip is shorter than MIN_VIDEO_SECONDS, loop it for at least MIN_VIDEO_SECONDS.
    // If longer, let it play completely up to MAX_VIDEO_SECONDS.
    const desiredSeconds =
      dur < MIN_VIDEO_SECONDS
        ? Math.max(configuredSeconds, MIN_VIDEO_SECONDS)
        : Math.min(MAX_VIDEO_SECONDS, Math.ceil(dur) + 0.5);
    targetDurationMsRef.current = desiredSeconds * 1000;
  }

  function handleVideoEnded(e) {
    if (roster.length <= 1) {
      e.currentTarget.currentTime = 0;
      e.currentTarget.play().catch(() => {});
      return;
    }
    const elapsed = Date.now() - slideStartedAtRef.current;
    if (elapsed >= MIN_VIDEO_SECONDS * 1000 - 400) {
      goNext();
    } else {
      // Short intro loop: keep looping smoothly until minimum showcase dwell completes
      e.currentTarget.currentTime = 0;
      e.currentTarget.play().catch(() => {});
    }
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        background:
          "radial-gradient(circle at 18% 22%, rgba(21,94,58,0.42), transparent 48%), radial-gradient(circle at 86% 18%, rgba(217,180,74,0.18), transparent 42%), linear-gradient(160deg, #040c08 0%, #071911 52%, #030906 100%)",
        color: "#f7f3e8",
        fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        display: "grid",
        gridTemplateRows: "auto 1fr auto",
        padding: "clamp(14px, 2vh, 26px) clamp(18px, 2.5vw, 38px)",
        gap: "clamp(12px, 1.8vh, 20px)",
        boxSizing: "border-box",
      }}
    >
      <style>{`
        @keyframes qclubProfileReveal {
          0% { opacity: 0; transform: translateY(14px) scale(0.985); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes qclubKenBurns {
          0% { transform: scale(1.0); }
          100% { transform: scale(1.07); }
        }
        @keyframes qclubPulseDot {
          0%, 100% { opacity: 0.55; transform: scale(1); }
          50% { opacity: 1; transform: scale(1.22); }
        }
      `}</style>

      {/* TOP BROADCAST HEADER */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          borderBottom: "1px solid rgba(217,180,74,0.28)",
          paddingBottom: "clamp(10px, 1.2vh, 16px)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              background: "linear-gradient(135deg, #f5dc86, #b98924)",
              color: "#06140d",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 950,
              fontSize: 22,
              boxShadow: "0 6px 20px rgba(217,180,74,0.35)",
              flexShrink: 0,
            }}
          >
            Q
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: "clamp(11px, 1vw, 13px)",
                fontWeight: 800,
                letterSpacing: "0.2em",
                color: "#d9b44a",
                textTransform: "uppercase",
              }}
            >
              {clubName} • PLAYER SPOTLIGHT
            </div>
            <div
              style={{
                fontSize: "clamp(18px, 1.9vw, 28px)",
                fontWeight: 900,
                letterSpacing: "-0.01em",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {selectedTournament
                ? `${tournamentDisplay(selectedTournament)} — Contender Profiles`
                : "Club Player Intro Videos & Profiles"}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
          {videoCount > 0 ? (
            <div
              style={{
                padding: "7px 14px",
                borderRadius: 999,
                background: "rgba(217,180,74,0.14)",
                border: "1px solid rgba(217,180,74,0.42)",
                fontSize: 13,
                fontWeight: 800,
                color: "#f5dc86",
              }}
            >
              🎬 {videoCount} Video{videoCount === 1 ? "" : "s"}
              {photoCount > 0 ? ` • 📷 ${photoCount} Photo${photoCount === 1 ? "" : "s"}` : ""}
            </div>
          ) : null}

          {roster.length > 0 ? (
            <div
              style={{
                padding: "7px 14px",
                borderRadius: 999,
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.14)",
                fontSize: 14,
                fontWeight: 900,
                letterSpacing: "0.06em",
              }}
            >
              {String(safeIndex + 1).padStart(2, "0")} / {String(roster.length).padStart(2, "0")}
            </div>
          ) : null}

          <div
            style={{
              padding: "7px 14px",
              borderRadius: 999,
              background: "rgba(16,185,129,0.14)",
              border: "1px solid rgba(16,185,129,0.38)",
              fontSize: 14,
              fontWeight: 800,
              color: "#a7f3d0",
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: paused ? "#f59e0b" : "#34d399",
                animation: paused ? "none" : "qclubPulseDot 1.6s ease-in-out infinite",
              }}
            />
            {paused ? "PAUSED" : formatClock(now) || "LIVE"}
          </div>
        </div>
      </header>

      {/* MAIN SPLIT STAGE */}
      {!activePlayer ? (
        <main
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            gap: 16,
            borderRadius: 28,
            background: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(217,180,74,0.25)",
            padding: 36,
          }}
        >
          <div style={{ fontSize: 56 }}>🎱</div>
          <h1 style={{ margin: 0, fontSize: "clamp(28px, 3.2vw, 46px)", fontWeight: 950 }}>
            Player Profile Showcase Ready
          </h1>
          <p
            style={{
              margin: 0,
              maxWidth: 680,
              fontSize: "clamp(16px, 1.5vw, 22px)",
              color: "rgba(247,243,232,0.78)",
              lineHeight: 1.5,
            }}
          >
            Upload player intro videos (.mp4 / .webm / .gif) or profile photos from{" "}
            <strong style={{ color: "#f5dc86" }}>theqclubpasighat.com/players</strong> or{" "}
            <strong style={{ color: "#f5dc86" }}>/tournament-register</strong>. This TV will
            update automatically within 30 seconds.
          </p>
        </main>
      ) : (
        <main
          key={`${activePlayer.id}-${safeIndex}`}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.18fr) minmax(0, 1fr)",
            gap: "clamp(18px, 2.6vw, 40px)",
            minHeight: 0,
            alignItems: "stretch",
            animation: "qclubProfileReveal 0.55s cubic-bezier(0.22, 1, 0.36, 1) both",
          }}
        >
          {/* LEFT: HERO VIDEO / PHOTO FRAME */}
          <section
            style={{
              position: "relative",
              borderRadius: 28,
              overflow: "hidden",
              background: "linear-gradient(145deg, #0b2417 0%, #05110b 100%)",
              border: "2px solid rgba(217,180,74,0.45)",
              boxShadow:
                "0 28px 70px rgba(0,0,0,0.55), inset 0 0 0 1px rgba(255,255,255,0.08)",
              minHeight: 0,
            }}
          >
            {hasRealVideo ? (
              <video
                ref={videoRef}
                key={activePlayer.videoUrl}
                src={activePlayer.videoUrl}
                poster={activePlayer.photoUrl || undefined}
                autoPlay
                muted={muted}
                playsInline
                onLoadedMetadata={handleVideoMetadata}
                onEnded={handleVideoEnded}
                onError={() => setVideoFailed(true)}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  objectPosition: "center 18%",
                  display: "block",
                }}
              />
            ) : activePlayer.videoUrl && isAnimatedImageUrl(activePlayer.videoUrl) ? (
              <img
                src={activePlayer.videoUrl}
                alt={activePlayer.name || "Player"}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  objectPosition: "center 18%",
                  display: "block",
                }}
              />
            ) : activePlayer.photoUrl ? (
              <img
                src={activePlayer.photoUrl}
                alt={activePlayer.name || "Player"}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  objectPosition: "center 18%",
                  display: "block",
                  animation: `qclubKenBurns ${configuredSeconds + 2}s ease-out forwards`,
                }}
              />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 18,
                  background:
                    "radial-gradient(circle at center, rgba(217,180,74,0.16), transparent 65%)",
                }}
              >
                <div
                  style={{
                    width: 170,
                    height: 170,
                    borderRadius: "50%",
                    border: "3px solid rgba(217,180,74,0.65)",
                    background: "rgba(10,34,22,0.9)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 66,
                    fontWeight: 950,
                    color: "#f5dc86",
                  }}
                >
                  {getInitials(activePlayer.name)}
                </div>
                <div style={{ fontSize: 18, color: "rgba(247,243,232,0.7)", fontWeight: 700 }}>
                  {activePlayer.name}
                </div>
              </div>
            )}

            {/* Subtle cinematic vignette */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                pointerEvents: "none",
                background:
                  "linear-gradient(180deg, rgba(4,12,8,0.28) 0%, transparent 24%, transparent 68%, rgba(4,12,8,0.82) 100%)",
              }}
            />

            {/* Top-left media badge */}
            <div
              style={{
                position: "absolute",
                top: 18,
                left: 18,
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 15px",
                borderRadius: 999,
                background: "rgba(4,12,8,0.72)",
                backdropFilter: "blur(10px)",
                border: "1px solid rgba(217,180,74,0.5)",
                fontSize: 13,
                fontWeight: 900,
                letterSpacing: "0.1em",
                color: "#f5dc86",
                textTransform: "uppercase",
              }}
            >
              {activePlayer.hasVideo && !videoFailed ? "🎬 INTRO PROFILE VIDEO" : "📷 PLAYER PROFILE"}
            </div>

            {/* Bottom overlay watermark */}
            <div
              style={{
                position: "absolute",
                left: 22,
                right: 22,
                bottom: 18,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div
                style={{
                  fontSize: "clamp(13px, 1.1vw, 16px)",
                  fontWeight: 800,
                  color: "rgba(255,255,255,0.86)",
                  textShadow: "0 2px 10px rgba(0,0,0,0.6)",
                }}
              >
                📍 {cityLabel}
              </div>
              {activePlayer.inTournament ? (
                <div
                  style={{
                    padding: "6px 12px",
                    borderRadius: 999,
                    background: "linear-gradient(135deg, rgba(217,180,74,0.92), rgba(185,137,36,0.92))",
                    color: "#06140d",
                    fontSize: 12,
                    fontWeight: 950,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                  }}
                >
                  OFFICIAL CONTENDER
                </div>
              ) : null}
            </div>
          </section>

          {/* RIGHT: PLAYER DETAILS & STATS */}
          <section
            style={{
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: "clamp(14px, 2vh, 24px)",
              minHeight: 0,
              padding: "clamp(8px, 1.5vh, 18px) 0",
            }}
          >
            {/* Badges */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
              {groupLabel ? (
                <span
                  style={{
                    padding: "7px 14px",
                    borderRadius: 999,
                    background: "rgba(217,180,74,0.16)",
                    border: "1px solid rgba(217,180,74,0.5)",
                    color: "#f5dc86",
                    fontSize: "clamp(12px, 1.05vw, 15px)",
                    fontWeight: 900,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                  }}
                >
                  {groupLabel}
                </span>
              ) : null}
              {games.map((g) => (
                <span
                  key={g}
                  style={{
                    padding: "7px 14px",
                    borderRadius: 999,
                    background: "rgba(16,185,129,0.14)",
                    border: "1px solid rgba(52,211,153,0.35)",
                    color: "#a7f3d0",
                    fontSize: "clamp(12px, 1.05vw, 15px)",
                    fontWeight: 800,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                  }}
                >
                  🎱 {g}
                </span>
              ))}
            </div>

            {/* Huge Broadcast Player Name */}
            <div>
              <h1
                style={{
                  margin: 0,
                  fontSize: "clamp(38px, 4.6vw, 74px)",
                  fontWeight: 950,
                  lineHeight: 1.02,
                  letterSpacing: "-0.02em",
                  color: "#ffffff",
                  textShadow: "0 6px 28px rgba(0,0,0,0.45)",
                }}
              >
                {activePlayer.name}
              </h1>
              {activePlayer.style ? (
                <div
                  style={{
                    marginTop: 10,
                    fontSize: "clamp(15px, 1.35vw, 22px)",
                    color: "#d9b44a",
                    fontWeight: 800,
                    letterSpacing: "0.04em",
                  }}
                >
                  Playing Style: {activePlayer.style}
                </div>
              ) : null}
            </div>

            {/* Bio */}
            {activePlayer.bio ? (
              <p
                style={{
                  margin: 0,
                  padding: "16px 20px",
                  borderRadius: 18,
                  background: "rgba(255,255,255,0.05)",
                  borderLeft: "4px solid #d9b44a",
                  fontSize: "clamp(16px, 1.45vw, 23px)",
                  lineHeight: 1.45,
                  color: "rgba(247,243,232,0.92)",
                  display: "-webkit-box",
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                }}
              >
                “{activePlayer.bio}”
              </p>
            ) : null}

            {/* 2x2 Broadcast Stat Cards */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: "clamp(10px, 1.4vw, 18px)",
              }}
            >
              <div
                style={{
                  padding: "clamp(14px, 1.8vh, 22px)",
                  borderRadius: 20,
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.1)",
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.14em", color: "#9fb3a6", textTransform: "uppercase" }}>
                  Snooker Record
                </div>
                <div style={{ marginTop: 6, fontSize: "clamp(24px, 2.5vw, 38px)", fontWeight: 950, color: "#f5dc86" }}>
                  {snookerWins}W – {snookerLosses}L
                </div>
              </div>

              <div
                style={{
                  padding: "clamp(14px, 1.8vh, 22px)",
                  borderRadius: 20,
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.1)",
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.14em", color: "#9fb3a6", textTransform: "uppercase" }}>
                  Best Break
                </div>
                <div style={{ marginTop: 6, fontSize: "clamp(24px, 2.5vw, 38px)", fontWeight: 950, color: "#ffffff" }}>
                  {bestBreak > 0 ? bestBreak : "—"}
                </div>
              </div>

              <div
                style={{
                  padding: "clamp(14px, 1.8vh, 22px)",
                  borderRadius: 20,
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.1)",
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.14em", color: "#9fb3a6", textTransform: "uppercase" }}>
                  Pool Record
                </div>
                <div style={{ marginTop: 6, fontSize: "clamp(24px, 2.5vw, 38px)", fontWeight: 950, color: "#a7f3d0" }}>
                  {poolWins}W – {poolLosses}L
                </div>
              </div>

              <div
                style={{
                  padding: "clamp(14px, 1.8vh, 22px)",
                  borderRadius: 20,
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.1)",
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: "0.14em", color: "#9fb3a6", textTransform: "uppercase" }}>
                  Experience
                </div>
                <div style={{ marginTop: 6, fontSize: "clamp(24px, 2.5vw, 38px)", fontWeight: 950, color: "#ffffff" }}>
                  {activePlayer.yearsPlaying
                    ? `${activePlayer.yearsPlaying} ${String(activePlayer.yearsPlaying).toLowerCase().includes("yr") || String(activePlayer.yearsPlaying).toLowerCase().includes("year") ? "" : "Yrs"}`.trim()
                    : cityLabel}
                </div>
              </div>
            </div>

            {/* Achievements Highlight */}
            {activePlayer.achievements ? (
              <div
                style={{
                  padding: "14px 18px",
                  borderRadius: 16,
                  background: "linear-gradient(90deg, rgba(217,180,74,0.18), rgba(217,180,74,0.05))",
                  border: "1px solid rgba(217,180,74,0.35)",
                  fontSize: "clamp(14px, 1.25vw, 19px)",
                  fontWeight: 700,
                  color: "#fae7a5",
                }}
              >
                🏆 {activePlayer.achievements}
              </div>
            ) : null}
          </section>
        </main>
      )}

      {/* BOTTOM PROGRESS BAR + UP NEXT STRIP */}
      <footer style={{ display: "grid", gap: 10 }}>
        {/* Gold Progress Bar */}
        <div
          style={{
            height: 5,
            width: "100%",
            borderRadius: 999,
            background: "rgba(255,255,255,0.1)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${roster.length <= 1 ? 100 : progress}%`,
              background: "linear-gradient(90deg, #d9b44a, #f9e498)",
              transition: "width 120ms linear",
            }}
          />
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          {/* UP NEXT QUEUE */}
          <div style={{ display: "flex", alignItems: "center", gap: 12, overflow: "hidden", minWidth: 0 }}>
            <span
              style={{
                fontSize: 12,
                fontWeight: 900,
                letterSpacing: "0.18em",
                color: "#d9b44a",
                textTransform: "uppercase",
                flexShrink: 0,
              }}
            >
              UP NEXT
            </span>
            {upNext.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  const idx = roster.findIndex((item) => item.id === p.id);
                  if (idx >= 0) setActiveIndex(idx);
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "6px 12px 6px 6px",
                  borderRadius: 14,
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  color: "#f7f3e8",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <SmallAvatar player={p} size={36} />
                <div style={{ textAlign: "left" }}>
                  <div style={{ fontSize: 13, fontWeight: 800, whiteSpace: "nowrap" }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: p.hasVideo ? "#f5dc86" : "#9fb3a6", fontWeight: 700 }}>
                    {p.hasVideo ? "🎬 Intro Video" : p.hasPhoto ? "📷 Photo" : "Profile"}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Subtle Domain + Hover Controls */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                opacity: controlsVisible ? 1 : 0.16,
                transition: "opacity 220ms ease",
              }}
            >
              <button
                type="button"
                onClick={goPrev}
                title="Previous Player (Left Arrow)"
                style={{
                  padding: "6px 10px",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.18)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#fff",
                  cursor: "pointer",
                  fontWeight: 800,
                }}
              >
                ◀
              </button>
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                title="Pause / Resume (Space)"
                style={{
                  padding: "6px 10px",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.18)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#fff",
                  cursor: "pointer",
                  fontWeight: 800,
                }}
              >
                {paused ? "▶" : "❚❚"}
              </button>
              <button
                type="button"
                onClick={goNext}
                title="Next Player (Right Arrow)"
                style={{
                  padding: "6px 10px",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.18)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#fff",
                  cursor: "pointer",
                  fontWeight: 800,
                }}
              >
                ▶
              </button>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                title="Mute / Unmute Video Sound (M)"
                style={{
                  padding: "6px 10px",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.18)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#fff",
                  cursor: "pointer",
                  fontWeight: 800,
                }}
              >
                {muted ? "🔇" : "🔊"}
              </button>
            </div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 900,
                letterSpacing: "0.08em",
                color: "rgba(217,180,74,0.85)",
              }}
            >
              theqclubpasighat.com
            </div>
          </div>
        </div>
      </footer>

      {/* Hidden preloader for next player photo */}
      {upNext[0]?.photoUrl ? (
        <img
          src={upNext[0].photoUrl}
          alt=""
          aria-hidden="true"
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
        />
      ) : null}
    </div>
  );
}
