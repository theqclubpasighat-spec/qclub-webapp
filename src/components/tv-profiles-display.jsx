import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { QCLUB_BUILD_VERSION } from "../generated/qclub-build-version";

const STATE_POLL_MS = 30000;
const VERSION_POLL_MS = 60000;

const CLUB_INTRO_VIDEOS = [
  { id: "intro-george-modi", name: "George Modi", videoUrl: "/tv-videos/george-modi.mp4" },
  { id: "intro-james", name: "James", videoUrl: "/tv-videos/james.mp4" },
  { id: "intro-kamin-tali", name: "Kamin Tali", videoUrl: "/tv-videos/kamin-tali.mp4" },
  { id: "intro-katem", name: "Katem", videoUrl: "/tv-videos/katem.mp4" },
  { id: "intro-kiron-1", name: "Kiron 1", videoUrl: "/tv-videos/kiron-1.mp4" },
  { id: "intro-kiron-2", name: "Kiron 2", videoUrl: "/tv-videos/kiron-2.mp4" },
  { id: "intro-kiron-3", name: "Kiron 3", videoUrl: "/tv-videos/kiron-3.mp4" },
  { id: "intro-kuuk-bhai", name: "Kuuk Bhai", videoUrl: "/tv-videos/kuuk-bhai.mp4" },
  { id: "intro-matthew", name: "Matthew", videoUrl: "/tv-videos/matthew.mp4" },
  { id: "intro-mibom-mibang", name: "Mibom Mibang", videoUrl: "/tv-videos/mibom-mibang.mp4" },
];

export function TvProfilesDisplay({ data }) {
  const location = useLocation();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const forceMute = params.get("sound") === "0";

  const [liveState, setLiveState] = useState(null);
  const [manifestVideos, setManifestVideos] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(forceMute);
  const [needsTapForSound, setNeedsTapForSound] = useState(false);

  const videoRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    async function pull() {
      try {
        const [stateRes, manifestRes] = await Promise.all([
          fetch("/api/snooker/v1/website/state", { cache: "no-store" }),
          fetch("/tv-videos/manifest.json", { cache: "no-store" }),
        ]);
        if (!cancelled && stateRes.ok) {
          const payload = await stateRes.json().catch(() => null);
          if (payload?.state) setLiveState(payload.state);
        }
        if (!cancelled && manifestRes.ok) {
          const m = await manifestRes.json().catch(() => null);
          if (Array.isArray(m?.videos)) setManifestVideos(m.videos);
        }
      } catch {
        // Keep current playlist on transient network glitch
      }
    }
    pull();
    const timer = window.setInterval(pull, STATE_POLL_MS);
    const versionTimer = window.setInterval(async () => {
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const payload = await res.json().catch(() => null);
        if (payload?.version && payload.version !== QCLUB_BUILD_VERSION) {
          window.location.reload();
        }
      } catch {
        // Ignore transient network errors
      }
    }, VERSION_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearInterval(versionTimer);
    };
  }, []);

  const playlist = useMemo(() => {
    const effective = liveState || data || {};
    const players = Array.isArray(effective.players) ? effective.players : [];
    const extraVideos = Array.isArray(effective.tvIntroVideos) ? effective.tvIntroVideos : [];
    const hiddenUrls = new Set(Array.isArray(effective.hiddenTvVideoUrls) ? effective.hiddenTvVideoUrls : []);
    const seen = new Set();
    const items = [];
    const isPlayableVideo = (url) =>
      Boolean(url) && !hiddenUrls.has(url) && !/\.(gif|webp|jpg|jpeg|png|svg)(\?|$)/i.test(url);

    for (const p of players) {
      const url = String(p?.videoUrl || p?.video || "").trim();
      if (!isPlayableVideo(url) || seen.has(url)) continue;
      seen.add(url);
      items.push({ id: p.id || url, name: p.name || "Player", videoUrl: url });
    }

    for (const v of extraVideos) {
      const url = String(typeof v === "string" ? v : v?.videoUrl || v?.url || "").trim();
      if (!isPlayableVideo(url) || seen.has(url)) continue;
      seen.add(url);
      items.push({ id: v?.id || url, name: v?.name || "Intro Video", videoUrl: url });
    }

    const folderList = manifestVideos.length > 0 ? manifestVideos : CLUB_INTRO_VIDEOS;
    for (const item of folderList) {
      const url = String(item?.videoUrl || "").trim();
      if (!isPlayableVideo(url) || seen.has(url)) continue;
      seen.add(url);
      items.push(item);
    }

    return items;
  }, [liveState, data, manifestVideos]);

  const safeIndex = playlist.length ? activeIndex % playlist.length : 0;
  const activeItem = playlist[safeIndex] || null;

  const goNext = useCallback(() => {
    if (playlist.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % playlist.length);
  }, [playlist.length]);

  const goPrev = useCallback(() => {
    if (playlist.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + playlist.length) % playlist.length);
  }, [playlist.length]);

  const unlockSound = useCallback(() => {
    if (forceMute) return;
    const el = videoRef.current;
    setMuted(false);
    setNeedsTapForSound(false);
    if (el) {
      el.muted = false;
      el.volume = 1;
      if (el.paused) el.play().catch(() => {});
    }
  }, [forceMute]);

  // Attempt unmuted playback automatically; if browser blocks unmuted autoplay on cold load,
  // start muted briefly and unlock full sound on the very first click/tap/remote-OK press.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeItem?.videoUrl) return;
    el.muted = muted;
    el.volume = 1;
    const p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        if (!el.muted) {
          el.muted = true;
          setMuted(true);
          setNeedsTapForSound(true);
          el.play().catch(() => {});
        }
      });
    }
  }, [activeItem?.videoUrl, muted]);

  useEffect(() => {
    if (!needsTapForSound) return;
    const onUnlock = () => unlockSound();
    window.addEventListener("pointerdown", onUnlock, { once: true });
    window.addEventListener("keydown", onUnlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onUnlock);
      window.removeEventListener("keydown", onUnlock);
    };
  }, [needsTapForSound, unlockSound]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "ArrowRight") goNext();
      else if (e.key === "ArrowLeft") goPrev();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goNext, goPrev]);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "#000000",
        overflow: "hidden",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      {activeItem ? (
        <video
          ref={videoRef}
          key={activeItem.videoUrl}
          src={activeItem.videoUrl}
          autoPlay
          muted={muted}
          playsInline
          loop={playlist.length === 1}
          onEnded={goNext}
          onError={goNext}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            display: "block",
            background: "#000000",
          }}
        />
      ) : null}

      {/* Minimalist Top Bar: Small Home button + The Q Club Pasighat */}
      <div
        style={{
          position: "fixed",
          top: 14,
          left: 16,
          right: 16,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          pointerEvents: "none",
          zIndex: 10,
        }}
      >
        <Link
          to="/"
          style={{
            pointerEvents: "auto",
            padding: "6px 12px",
            borderRadius: 999,
            background: "rgba(0, 0, 0, 0.55)",
            border: "1px solid rgba(255, 255, 255, 0.22)",
            color: "#ffffff",
            fontSize: 12,
            fontWeight: 700,
            textDecoration: "none",
            backdropFilter: "blur(6px)",
          }}
        >
          ← Home
        </Link>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {needsTapForSound ? (
            <button
              type="button"
              onClick={unlockSound}
              style={{
                pointerEvents: "auto",
                padding: "6px 12px",
                borderRadius: 999,
                background: "rgba(217, 180, 74, 0.9)",
                border: "none",
                color: "#09130d",
                fontSize: 12,
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              🔊 Tap / Press OK for Sound
            </button>
          ) : null}
          <div
            style={{
              padding: "6px 14px",
              borderRadius: 999,
              background: "rgba(0, 0, 0, 0.55)",
              border: "1px solid rgba(217, 180, 74, 0.45)",
              color: "#f5dc86",
              fontSize: 13,
              fontWeight: 800,
              letterSpacing: "0.06em",
              backdropFilter: "blur(6px)",
            }}
          >
            The Q Club Pasighat
          </div>
        </div>
      </div>
    </div>
  );
}

export default TvProfilesDisplay;
