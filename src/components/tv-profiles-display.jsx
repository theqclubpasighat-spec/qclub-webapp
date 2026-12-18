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
  const [activeSlot, setActiveSlot] = useState(0); // 0 or 1 (dual-deck seamless crossfade)
  const [slotUrls, setSlotUrls] = useState(["", ""]);
  const [muted, setMuted] = useState(forceMute);
  const [needsTapForSound, setNeedsTapForSound] = useState(false);

  const videoRefs = [useRef(null), useRef(null)];
  const advancingRef = useRef(false);
  const prerollingRef = useRef(false);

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
  const nextIndex = playlist.length > 1 ? (safeIndex + 1) % playlist.length : safeIndex;
  const activeUrl = activeItem?.videoUrl || "";
  const nextUrl = playlist.length > 1 ? playlist[nextIndex]?.videoUrl || "" : "";

  // Sync active slot immediately; preload + warm the back slot after the 500ms crossfade finishes
  // so the outgoing video fades out smoothly before its src is replaced.
  useEffect(() => {
    if (!activeUrl) return;
    prerollingRef.current = false;
    setSlotUrls((prev) => {
      if (prev[activeSlot] === activeUrl) return prev;
      const copy = [...prev];
      copy[activeSlot] = activeUrl;
      return copy;
    });
    const backSlot = 1 - activeSlot;
    const timer = window.setTimeout(() => {
      const backEl = videoRefs[backSlot].current;
      if (backEl) {
        try {
          backEl.pause();
        } catch {
          // Ignore pause errors
        }
      }
      setSlotUrls((prev) => {
        if (prev[backSlot] === nextUrl) return prev;
        const copy = [...prev];
        copy[backSlot] = nextUrl;
        return copy;
      });
      if (nextUrl) {
        // Warm HTTP cache in the background so Android TV has the full MP4 ready locally.
        fetch(nextUrl, { cache: "force-cache" }).catch(() => {});
      }
    }, 520);
    return () => window.clearTimeout(timer);
  }, [activeSlot, activeUrl, nextUrl]);

  const goNext = useCallback(() => {
    if (playlist.length <= 1 || advancingRef.current) return;
    advancingRef.current = true;
    prerollingRef.current = false;
    const nextSlot = 1 - activeSlot;
    const nextEl = videoRefs[nextSlot].current;
    if (nextEl && nextUrl) {
      try {
        nextEl.muted = muted;
        nextEl.volume = 1;
        if (nextEl.paused) {
          const p = nextEl.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } catch {
        // Fallback handled by activeSlot effect
      }
    }
    setActiveSlot(nextSlot);
    setActiveIndex((prev) => (prev + 1) % playlist.length);
    window.setTimeout(() => {
      advancingRef.current = false;
    }, 650);
  }, [playlist.length, activeSlot, nextUrl, muted]);

  const startPreroll = useCallback(() => {
    if (playlist.length <= 1 || prerollingRef.current || advancingRef.current) return;
    const nextSlot = 1 - activeSlot;
    const nextEl = videoRefs[nextSlot].current;
    if (!nextEl || !nextUrl) return;
    prerollingRef.current = true;
    try {
      nextEl.muted = true; // Stay silent while hidden behind frontSlot until decoder is moving
      nextEl.volume = 1;
      const p = nextEl.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          prerollingRef.current = false;
        });
      }
    } catch {
      prerollingRef.current = false;
    }
  }, [playlist.length, activeSlot, nextUrl]);

  const goPrev = useCallback(() => {
    if (playlist.length <= 1 || advancingRef.current) return;
    advancingRef.current = true;
    const prevIdx = (safeIndex - 1 + playlist.length) % playlist.length;
    const prevUrl = playlist[prevIdx]?.videoUrl || "";
    const nextSlot = 1 - activeSlot;
    setSlotUrls((prev) => {
      const copy = [...prev];
      copy[nextSlot] = prevUrl;
      return copy;
    });
    setActiveSlot(nextSlot);
    setActiveIndex(prevIdx);
    window.setTimeout(() => {
      advancingRef.current = false;
    }, 600);
  }, [playlist, safeIndex, activeSlot]);

  const unlockSound = useCallback(() => {
    if (forceMute) return;
    const el = videoRefs[activeSlot].current;
    setMuted(false);
    setNeedsTapForSound(false);
    if (el) {
      el.muted = false;
      el.volume = 1;
      if (el.paused) el.play().catch(() => {});
    }
  }, [forceMute, activeSlot]);

  // Attempt unmuted playback automatically on the active deck; if browser blocks unmuted autoplay on cold load,
  // start muted briefly and unlock full sound on the very first click/tap/remote-OK press.
  useEffect(() => {
    const el = videoRefs[activeSlot].current;
    const currentUrl = slotUrls[activeSlot];
    if (!el || !currentUrl) return;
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
  }, [activeSlot, slotUrls, muted]);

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
      {[0, 1].map((slot) => {
        const isActive = slot === activeSlot;
        const src = slotUrls[slot];
        if (!src) return null;
        return (
          <video
            key={slot}
            ref={videoRefs[slot]}
            src={src}
            preload="auto"
            autoPlay={isActive}
            muted={isActive ? muted : true}
            playsInline
            loop={playlist.length === 1 && isActive}
            onTimeUpdate={
              playlist.length > 1
                ? (e) => {
                    const el = e.currentTarget;
                    if (isActive) {
                      // Start pre-rolling the hidden back deck ~0.85s before the end so its hardware
                      // decoder is already moving before we reveal it.
                      if (
                        !advancingRef.current &&
                        !prerollingRef.current &&
                        el.duration > 1.2 &&
                        el.currentTime >= el.duration - 0.85
                      ) {
                        startPreroll();
                      }
                    } else if (prerollingRef.current && !advancingRef.current && el.currentTime > 0.02) {
                      // Back deck has decoded & advanced past frame 0 — flip & crossfade now!
                      goNext();
                    }
                  }
                : undefined
            }
            onPlaying={
              !isActive && playlist.length > 1
                ? () => {
                    if (prerollingRef.current && !advancingRef.current) {
                      goNext();
                    }
                  }
                : undefined
            }
            onEnded={isActive ? goNext : undefined}
            onError={isActive ? goNext : undefined}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "contain",
              display: "block",
              background: "#000000",
              opacity: isActive ? 1 : 0,
              zIndex: isActive ? 2 : 1,
              transition: "opacity 500ms ease-in-out",
              pointerEvents: isActive ? "auto" : "none",
            }}
          />
        );
      })}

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
