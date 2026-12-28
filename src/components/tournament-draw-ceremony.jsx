import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import {
  generateGroupToKnockoutBracket,
  suggestAutoGroups,
} from "../lib/tournament-draw-helpers";
import { BlackBallDrawCanvas } from "./black-ball-draw-canvas.jsx";

const DEMO_TWIRL_PLAYERS = [
  { id: "demo_kamin", name: "Kamin", photoUrl: "/demo-players/p2.jpg", clubRegion: "Pasighat", seedRank: 1 },
  { id: "demo_george", name: "George", photoUrl: "/demo-players/p4.jpg", clubRegion: "Itanagar", seedRank: 2 },
  { id: "demo_katem", name: "Katem", photoUrl: "/demo-players/p1.jpg", clubRegion: "Pasighat", seedRank: null },
  { id: "demo_wilson", name: "Wilson", photoUrl: "/demo-players/p3.jpg", clubRegion: "Dibrugarh", seedRank: null },
];

function getAudioContext(ref) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ref.current) ref.current = new AudioCtx();
    if (ref.current.state === "suspended") ref.current.resume().catch(() => {});
    return ref.current;
  } catch {
    return null;
  }
}

function playFilteredVoice(audioRef, freq, { duration = 1.4, type = "sine", peakGain = 0.06, attack = 0.08, delay = 0, cutoff = 650 } = {}) {
  try {
    const ctx = getAudioContext(audioRef);
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peakGain, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  } catch {
    // Ignore audio errors on restricted TV browsers
  }
}

function playCinematicSwirlPulse(audioRef, step = 0) {
  // Deep cinema heartbeat + warm low-filtered string pad
  const roots = [73.42, 73.42, 87.31, 82.41]; // D2, D2, F2, E2
  const root = roots[step % roots.length];
  playFilteredVoice(audioRef, root, { duration: 0.75, type: "sine", peakGain: 0.12, attack: 0.04, cutoff: 260 });
  playFilteredVoice(audioRef, root * 2, { duration: 1.1, type: "triangle", peakGain: 0.04, attack: 0.18, cutoff: 420 });
  if (step % 2 === 0) {
    playFilteredVoice(audioRef, root * 3, { duration: 1.4, type: "sine", peakGain: 0.025, attack: 0.25, cutoff: 700 });
  }
}

function playRevealFanfare(audioRef, step = 0) {
  // Lush warm cinematic chord swell (Dm9 -> Fmaj9 feel)
  const chords = [
    [146.83, 220.0, 261.63, 329.63], // Dm9
    [174.61, 261.63, 329.63, 392.0], // Fmaj9
    [196.0, 293.66, 349.23, 440.0],  // Gsus4/9
    [220.0, 277.18, 329.63, 440.0],  // A major warm
  ];
  const notes = chords[step % chords.length];
  notes.forEach((f, idx) => {
    playFilteredVoice(audioRef, f, {
      duration: 2.6,
      type: idx === 0 ? "triangle" : "sine",
      peakGain: idx === 0 ? 0.08 : 0.045,
      attack: 0.18,
      delay: idx * 0.06,
      cutoff: 1100,
    });
  });
}

function fadeAudioVolume(audioEl, targetVol, durationMs = 600) {
  if (!audioEl) return;
  try {
    const startVol = audioEl.volume;
    const steps = 15;
    const stepMs = Math.max(20, Math.floor(durationMs / steps));
    let i = 0;
    if (audioEl._fadeTimer) window.clearInterval(audioEl._fadeTimer);
    audioEl._fadeTimer = window.setInterval(() => {
      i += 1;
      const t = Math.min(1, i / steps);
      audioEl.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * t));
      if (t >= 1) {
        window.clearInterval(audioEl._fadeTimer);
        audioEl._fadeTimer = null;
        if (targetVol === 0) audioEl.pause();
      }
    }, stepMs);
  } catch {}
}

const clientTtsCache = new Map([
  [
    "Fenrir:Welcome to The Q Club Snooker Open Championship at Pasighat! Let the official draw begin!",
    "/audio/announcer-welcome.wav",
  ],
  [
    "Fenrir:The official draw is complete! Let the championship begin!",
    "/audio/announcer-complete.wav",
  ],
  [
    "Fenrir:Next contender! Group A, Slot 1: Kamin!",
    "/audio/announcer-demo-1.wav",
  ],
  [
    "Fenrir:Here we go! Group A blockbuster clash! Kamin, versus, George!",
    "/audio/announcer-demo-2.wav",
  ],
  [
    "Fenrir:Next contender! Group B, Slot 1: Katem!",
    "/audio/announcer-demo-3.wav",
  ],
  [
    "Fenrir:Here we go! Group B blockbuster clash! Katem, versus, Wilson!",
    "/audio/announcer-demo-4.wav",
  ],
]);
const inFlightTtsRequests = new Map();
let activeTtsAudioEl = null;

function buildDrawAnnouncementText(drawOrder, index) {
  const drawn = drawOrder?.[index];
  if (!drawn) return "";
  const sameGroup = drawOrder.slice(0, index + 1).filter((a) => a.groupName === drawn.groupName);
  if (sameGroup.length >= 2 && sameGroup.length % 2 === 0) {
    const opp = sameGroup[sameGroup.length - 2];
    return `Here we go! ${drawn.groupName} blockbuster clash! ${opp.playerName}, versus, ${drawn.playerName}!`;
  }
  return `Next contender! ${drawn.groupName}, Slot ${drawn.slotIndex}: ${drawn.playerName}!`;
}

async function fetchGeminiTtsUrl(text, voice = "Fenrir") {
  const clean = String(text || "").trim();
  if (!clean) return null;
  const key = `${voice}:${clean}`;
  if (clientTtsCache.has(key)) return clientTtsCache.get(key);
  if (inFlightTtsRequests.has(key)) return inFlightTtsRequests.get(key);

  const reqPromise = (async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 35000);
    try {
      const res = await fetch("/api/snooker/v1/tournaments/draw-tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean, voice }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size < 100) return null;
      const url = URL.createObjectURL(blob);
      clientTtsCache.set(key, url);
      return url;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
      inFlightTtsRequests.delete(key);
    }
  })();

  inFlightTtsRequests.set(key, reqPromise);
  return reqPromise;
}

function speakBroadcastAnnouncement(text, enabled = true, audioEl = null, ttsEl = null) {
  try {
    if (!enabled || typeof window === "undefined") return;
    const clean = String(text || "").trim();
    if (!clean) return;
    const cacheKey = `Fenrir:${clean}`;

    const playUrl = (url) => {
      if (!url) return;
      const el = ttsEl || activeTtsAudioEl || new Audio();
      if (activeTtsAudioEl && activeTtsAudioEl !== el) {
        try {
          activeTtsAudioEl.pause();
          activeTtsAudioEl.currentTime = 0;
        } catch {}
      }
      activeTtsAudioEl = el;
      try {
        el.pause();
      } catch {}
      el.src = url;
      el.volume = 1;
      el.muted = false;
      if (audioEl && !audioEl.paused) fadeAudioVolume(audioEl, 0.18, 220);
      const restoreBg = () => {
        if (audioEl && !audioEl.paused) fadeAudioVolume(audioEl, 0.55, 500);
      };
      el.onended = restoreBg;
      el.onerror = restoreBg;
      el.play().catch(restoreBg);
    };

    // Play synchronously inside user gesture if already cached (critical for iOS Safari / mobile!)
    if (clientTtsCache.has(cacheKey)) {
      playUrl(clientTtsCache.get(cacheKey));
      return;
    }

    fetchGeminiTtsUrl(clean, "Fenrir").then((url) => {
      if (url) playUrl(url);
    });
  } catch {
    // Keep ceremony smooth without falling back to robotic browser TTS
  }
}

function PlayerPortrait({ name, photoUrl, size = 48, border = "2px solid #d9b44a" }) {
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
        border,
        boxShadow: "0 0 18px rgba(217, 180, 74, 0.45)",
        flexShrink: 0,
      }}
    />
  ) : (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: "linear-gradient(135deg, #1b4d33, #0c2418)",
        border,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontWeight: 900,
        fontSize: Math.max(12, Math.floor(size * 0.36)),
        color: "#f7e08a",
        flexShrink: 0,
      }}
    >
      {initials || "P"}
    </div>
  );
}

function PlayerMediaFrame({ player, fallbackSize = 64 }) {
  const videoUrl = player?.videoUrl || null;
  const photoUrl = player?.photoUrl || null;
  if (videoUrl) {
    const isAnimatedImg = /\.(gif|webp)(\?|$)/i.test(videoUrl);
    if (isAnimatedImg) {
      return <img src={videoUrl} alt={player?.playerName || "Player"} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 15%" }} />;
    }
    return (
      <video
        src={videoUrl}
        poster={photoUrl || undefined}
        autoPlay
        loop
        muted
        playsInline
        style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 15%" }}
      />
    );
  }
  if (photoUrl) {
    return <img src={photoUrl} alt={player?.playerName || "Player"} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 15%" }} />;
  }
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: fallbackSize, fontWeight: 950, color: "#f2d16b" }}>
      {player?.playerName || "Player"}
    </div>
  );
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
        videoUrl: p.videoUrl || p.video || null,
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
  const [isDemoPreview, setIsDemoPreview] = useState(false);
  const [revealedCount, setRevealedCount] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [ceremonyPhase, setCeremonyPhase] = useState("reveal"); // "intro" (5s) | "swirl" (4s) | "reveal" (6s)
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [customMusicUrl, setCustomMusicUrl] = useState("/audio/draw-theme.mp3");
  const [customMusicName, setCustomMusicName] = useState("Official Broadcast Theme");
  const [isTheaterMode, setIsTheaterMode] = useState(displayOnly);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [redrawReason, setRedrawReason] = useState("");

  const canvasRef = useRef(null);
  const theaterRef = useRef(null);
  const ballsRef = useRef([]);
  const imageCacheRef = useRef(new Map());
  const audioRef = useRef(null);
  const bgAudioRef = useRef(null);
  const ttsAudioRef = useRef(null);
  const lastSeenSessionIdRef = useRef(null);

  function unlockTtsAudio() {
    const el = ttsAudioRef.current;
    if (!el) return;
    try {
      el.muted = true;
      el.src = "/audio/announcer-welcome.wav";
      el.play().then(() => {
        el.pause();
        el.currentTime = 0;
        el.muted = false;
      }).catch(() => {
        el.muted = false;
      });
    } catch {}
  }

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
        const incoming = payload.session;
        const isNewSession = lastSeenSessionIdRef.current !== incoming.id;
        lastSeenSessionIdRef.current = incoming.id;
        setSession(incoming);
        setIsDemoPreview(false);
        if (displayOnly && isNewSession) {
          const ageMs = Date.now() - Date.parse(incoming.createdAt || 0);
          const isFreshLiveDraw = Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 120000 && incoming.status !== "locked";
          if (isFreshLiveDraw) {
            setRevealedCount(0);
            setCeremonyPhase("intro");
            setIsPaused(false);
            setIsPlaying(true);
            speakBroadcastAnnouncement(
              "Welcome to The Q Club Snooker Open Championship at Pasighat! Let the official draw begin!",
              soundEnabled,
              bgAudioRef.current,
              ttsAudioRef.current
            );
          } else {
            setRevealedCount(incoming.drawOrder?.length || 0);
            setCeremonyPhase("reveal");
            setIsPlaying(false);
          }
        }
      } else if (payload?.ok && !payload.session) {
        lastSeenSessionIdRef.current = null;
        setSession(null);
        if (displayOnly) {
          setRevealedCount(0);
          setIsPlaying(false);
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

  // Preload player photos into Image objects for crisp circular canvas rendering
  useEffect(() => {
    const allSources = [
      ...registeredPlayers.map((p) => p.photoUrl),
      ...(session?.drawOrder || []).map((a) => a.photoUrl),
      ...DEMO_TWIRL_PLAYERS.map((p) => p.photoUrl),
    ].filter(Boolean);

    for (const url of allSources) {
      if (imageCacheRef.current.has(url)) continue;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      imageCacheRef.current.set(url, img);
    }
  }, [registeredPlayers, session]);

  const remainingBalls = useMemo(() => {
    const order = session?.drawOrder || [];
    const revealedIds = new Set(order.slice(0, revealedCount).map((a) => a.playerId));
    const pool = order.length > 0 ? order : registeredPlayers.map((p) => ({ playerId: p.id, playerName: p.name, photoUrl: p.photoUrl }));
    return pool.filter((p) => !revealedIds.has(p.playerId));
  }, [session, revealedCount, registeredPlayers]);

  useEffect(() => {
    ballsRef.current = remainingBalls.map((p, idx) => ({
      ...p,
      x: 130 + ((idx * 53) % 160),
      y: 130 + ((idx * 41) % 150),
      vx: (idx % 2 === 0 ? 1 : -1) * (2.6 + (idx % 3)),
      vy: (idx % 3 === 0 ? -1 : 1) * (2.4 + (idx % 4)),
      angle: (idx * 0.7) % (Math.PI * 2),
      spin: (idx % 2 === 0 ? 1 : -1) * 0.045,
      r: remainingBalls.length <= 6 ? 38 : 30,
    }));
  }, [remainingBalls]);

  // Dramatic swirling & twirling lottery bucket animation
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let animId = 0;
    let frame = 0;

    function tick() {
      frame += 1;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const radius = Math.min(w, h) * 0.44;

      // Outer broadcast glow
      ctx.save();
      const grad = ctx.createRadialGradient(cx, cy - 30, radius * 0.2, cx, cy, radius);
      grad.addColorStop(0, "rgba(25, 68, 46, 0.58)");
      grad.addColorStop(1, "rgba(7, 22, 14, 0.85)");
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = isPlaying && !isPaused ? "#f2d16b" : "#c79e36";
      ctx.stroke();

      // Rotating inner orbital ring for dramatic twirl feel
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(frame * (isPlaying && !isPaused ? 0.035 : 0.008));
      ctx.beginPath();
      ctx.setLineDash([14, 10]);
      ctx.arc(0, 0, radius - 10, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(242, 209, 107, 0.35)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      const speedMult = isPlaying && !isPaused ? 2.15 : 0.5;
      for (const b of ballsRef.current) {
        b.x += b.vx * speedMult;
        b.y += b.vy * speedMult;
        b.angle += b.spin * speedMult;

        const dx = b.x - cx;
        const dy = b.y - cy;
        const dist = Math.hypot(dx, dy);
        if (dist + b.r > radius - 6) {
          const nx = dx / (dist || 1);
          const ny = dy / (dist || 1);
          const dot = b.vx * nx + b.vy * ny;
          b.vx -= 2 * dot * nx;
          b.vy -= 2 * dot * ny;
          b.x = cx + nx * (radius - b.r - 7);
          b.y = cy + ny * (radius - b.r - 7);
        }

        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(Math.sin(b.angle) * 0.22);

        // Clip circular ball & draw player portrait if loaded
        ctx.beginPath();
        ctx.arc(0, 0, b.r, 0, Math.PI * 2);
        ctx.closePath();
        ctx.save();
        ctx.clip();

        const img = b.photoUrl ? imageCacheRef.current.get(b.photoUrl) : null;
        if (img && img.complete && img.naturalWidth > 0) {
          const scale = Math.max((b.r * 2) / img.naturalWidth, (b.r * 2) / img.naturalHeight);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          // Align near upper third so player faces are centered inside the ball
          ctx.drawImage(img, -dw / 2, -dh * 0.28, dw, dh);
        } else {
          ctx.fillStyle = "#163826";
          ctx.fillRect(-b.r, -b.r, b.r * 2, b.r * 2);
          ctx.fillStyle = "#ffffff";
          ctx.font = "bold 12px Inter, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(b.playerName || "P").slice(0, 7).toUpperCase(), 0, 0);
        }
        ctx.restore();

        // Gold rim & glossy highlight
        ctx.beginPath();
        ctx.arc(0, 0, b.r, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#f2d16b";
        ctx.stroke();

        ctx.restore();
      }
      ctx.restore();
      animId = window.requestAnimationFrame(tick);
    }

    animId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(animId);
  }, [isPlaying, isPaused, isTheaterMode, revealedCount, ceremonyPhase]);

  // Pre-warm player reveal announcements (2 at a time) in the background so playback is instant
  useEffect(() => {
    if (!soundEnabled || !session?.drawOrder?.length) return;
    let cancelled = false;
    (async () => {
      for (let i = 0; i < session.drawOrder.length; i += 2) {
        if (cancelled) break;
        const batch = [
          buildDrawAnnouncementText(session.drawOrder, i),
          buildDrawAnnouncementText(session.drawOrder, i + 1),
        ].filter(Boolean);
        await Promise.all(batch.map((phrase) => fetchGeminiTtsUrl(phrase, "Fenrir")));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.id, soundEnabled]);

  // Background music: plays bundled/custom orchestral MP3 with smooth fade-out for short draws & seamless loop for long draws
  useEffect(() => {
    const audioEl = bgAudioRef.current;
    if (customMusicUrl && audioEl) {
      if (isPlaying && !isPaused && soundEnabled) {
        if (audioEl.paused) {
          audioEl.volume = 0.05;
          audioEl.play().then(() => fadeAudioVolume(audioEl, 0.55, 800)).catch(() => {});
        } else {
          fadeAudioVolume(audioEl, 0.55, 500);
        }
      } else if (!audioEl.paused) {
        fadeAudioVolume(audioEl, 0, isPaused ? 350 : 2400);
      }
      return;
    }
    if (!isPlaying || isPaused || !soundEnabled) return;
    let beat = 0;
    playCinematicSwirlPulse(audioRef, beat++);
    const musicTimer = window.setInterval(() => {
      playCinematicSwirlPulse(audioRef, beat++);
    }, 850);
    return () => window.clearInterval(musicTimer);
  }, [isPlaying, isPaused, soundEnabled, customMusicUrl]);

  // Dramatic pacing: 5s Opening Announcement -> 4s Swirling Bucket -> 6s Giant Portrait / VS Clash (10s per draw)
  useEffect(() => {
    if (!isPlaying || isPaused || !session?.drawOrder) return;
    if (revealedCount >= session.drawOrder.length && ceremonyPhase === "reveal") {
      const doneTimer = window.setTimeout(() => {
        setIsPlaying(false);
        if (soundEnabled) playRevealFanfare(audioRef, 1);
        speakBroadcastAnnouncement("The official draw is complete! Let the championship begin!", soundEnabled, bgAudioRef.current, ttsAudioRef.current);
      }, 6000);
      return () => window.clearTimeout(doneTimer);
    }

    if (ceremonyPhase === "intro") {
      // Pre-warm first contender announcement while intro plays
      const first = session.drawOrder?.[0];
      if (soundEnabled && first) {
        fetchGeminiTtsUrl(`Next contender! ${first.groupName}, Slot ${first.slotIndex}: ${first.playerName}!`);
      }
      const introTimer = window.setTimeout(() => {
        setCeremonyPhase("swirl");
      }, 5000);
      return () => window.clearTimeout(introTimer);
    }

    if (ceremonyPhase === "swirl") {
      const revealTimer = window.setTimeout(() => {
        const nextIdx = Math.min(session.drawOrder.length, revealedCount + 1);
        const drawn = session.drawOrder[nextIdx - 1];
        setRevealedCount(nextIdx);
        setCeremonyPhase("reveal");
        if (soundEnabled) playRevealFanfare(audioRef, revealedCount);
        if (drawn) {
          const sameGroup = session.drawOrder.slice(0, nextIdx).filter((a) => a.groupName === drawn.groupName);
          if (sameGroup.length >= 2 && sameGroup.length % 2 === 0) {
            const opp = sameGroup[sameGroup.length - 2];
            speakBroadcastAnnouncement(`Here we go! ${drawn.groupName} blockbuster clash! ${opp.playerName}, versus, ${drawn.playerName}!`, soundEnabled, bgAudioRef.current, ttsAudioRef.current);
          } else {
            speakBroadcastAnnouncement(`Next contender! ${drawn.groupName}, Slot ${drawn.slotIndex}: ${drawn.playerName}!`, soundEnabled, bgAudioRef.current, ttsAudioRef.current);
          }
        }
      }, 4000);
      return () => window.clearTimeout(revealTimer);
    }

    const nextSwirlTimer = window.setTimeout(() => {
      setCeremonyPhase("swirl");
    }, 6000);
    return () => window.clearTimeout(nextSwirlTimer);
  }, [isPlaying, isPaused, revealedCount, ceremonyPhase, session, soundEnabled]);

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

  function openTheaterFullscreen() {
    setIsTheaterMode(true);
    try {
      const el = document.documentElement;
      if (el?.requestFullscreen && !document.fullscreenElement) {
        el.requestFullscreen().catch(() => {});
      }
    } catch {}
  }

  function closeTheaterFullscreen() {
    setIsTheaterMode(false);
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
  }

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape" && isTheaterMode && !displayOnly) {
        setIsTheaterMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isTheaterMode, displayOnly]);

  function handleTestDramaticTwirl() {
    setErrorMsg("");
    setIsDemoPreview(true);
    openTheaterFullscreen();
    const useRegistered = registeredPlayers.length >= 2;
    const sourcePlayers = useRegistered ? registeredPlayers : DEMO_TWIRL_PLAYERS;
    const half = Math.ceil(sourcePlayers.length / 2);
    const demoOrder = sourcePlayers.map((p, idx) => {
      const inGroupA = idx < half;
      return {
        playerId: p.id,
        playerName: p.name,
        photoUrl: p.photoUrl || null,
        groupName: inGroupA ? "Group A" : "Group B",
        drawPosition: idx + 1,
        slotIndex: inGroupA ? idx + 1 : idx - half + 1,
        seedRank: p.seedRank || null,
      };
    });
    const groupA = demoOrder.filter((p) => p.groupName === "Group A");
    const groupB = demoOrder.filter((p) => p.groupName === "Group B");
    const demoFixtures = [];
    if (groupA.length >= 2) {
      demoFixtures.push({ groupName: "Group A", roundNumber: 1, matchNumber: 1, player1Id: groupA[0].playerId, player2Id: groupA[1].playerId, isBye: false });
    }
    if (groupB.length >= 2) {
      demoFixtures.push({ groupName: "Group B", roundNumber: 1, matchNumber: 1, player1Id: groupB[0].playerId, player2Id: groupB[1].playerId, isBye: false });
    }
    setSession({
      id: "demo_twirl_preview",
      version: 1,
      status: "demo_preview",
      drawMode: "random",
      groups: [
        { name: "Group A", capacity: groupA.length, sortOrder: 1 },
        ...(groupB.length > 0 ? [{ name: "Group B", capacity: groupB.length, sortOrder: 2 }] : []),
      ],
      drawOrder: demoOrder,
      fixtures: demoFixtures,
    });
    setRevealedCount(0);
    setCeremonyPhase("intro");
    setIsPaused(false);
    setIsPlaying(true);
    if (bgAudioRef.current && soundEnabled) {
      bgAudioRef.current.currentTime = 0;
      bgAudioRef.current.play().catch(() => {});
    }
    speakBroadcastAnnouncement(
      "Welcome to The Q Club Snooker Open Championship at Pasighat! Let the official draw begin!",
      soundEnabled,
      bgAudioRef.current,
      ttsAudioRef.current
    );
    setStatusMsg("DEMO PREVIEW: Opening announcement + 10s-per-draw dramatic ceremony started!");
  }

  async function handleExecuteDraw() {
    setErrorMsg("");
    setIsDemoPreview(false);
    setStatusMsg("Generating cryptographically verified draw on server...");
    if (soundEnabled) unlockTtsAudio();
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
            roundBestOf: tournament?.roundBestOf || undefined,
          },
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || "Draw execution failed");
      setSession(payload.session);
      setRevealedCount(0);
      setCeremonyPhase("intro");
      setIsPaused(false);
      setIsPlaying(true);
      openTheaterFullscreen();
      if (bgAudioRef.current && soundEnabled) {
        bgAudioRef.current.currentTime = 0;
        bgAudioRef.current.play().catch(() => {});
      }
      speakBroadcastAnnouncement(
        "Welcome to The Q Club Snooker Open Championship at Pasighat! Let the official draw begin!",
        soundEnabled,
        bgAudioRef.current,
        ttsAudioRef.current
      );
      setStatusMsg("Draw committed and saved. Ceremony reveal started!");
    } catch (err) {
      setErrorMsg(String(err.message || err));
      setStatusMsg("");
    }
  }

  async function handleLockDraw() {
    if (isDemoPreview) return;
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
    if (isDemoPreview) return;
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
          config: {
            drawMode,
            separateClubRegion,
            allowUnequal,
            groups: manualGroups,
            roundBestOf: tournament?.roundBestOf || undefined,
          },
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

  const videoById = useMemo(
    () => new Map(registeredPlayers.map((p) => [p.id, p.videoUrl || null])),
    [registeredPlayers]
  );
  const enrichMedia = (item) =>
    item ? { ...item, videoUrl: item.videoUrl || videoById.get(item.playerId) || null } : null;

  const latestRevealed = enrichMedia(session?.drawOrder?.[revealedCount - 1] || null);
  const revealedAllocations = (session?.drawOrder || []).slice(0, revealedCount).map(enrichMedia);

  // Latest head-to-head VS clash in the same group (when at least 2 players are revealed in a group)
  const latestClash = useMemo(() => {
    if (revealedAllocations.length < 2) return null;
    const last = revealedAllocations[revealedAllocations.length - 1];
    const groupMembers = revealedAllocations.filter((a) => a.groupName === last.groupName);
    if (groupMembers.length >= 2 && groupMembers.length % 2 === 0) {
      return {
        groupName: last.groupName,
        p1: groupMembers[groupMembers.length - 2],
        p2: groupMembers[groupMembers.length - 1],
      };
    }
    return null;
  }, [revealedAllocations]);

  return (
    <main style={{ minHeight: "100vh", background: "radial-gradient(circle at top, #0d2a1b 0%, #050f0a 70%)", color: "#f7fbf8", padding: "24px", fontFamily: "Inter, system-ui, sans-serif" }}>
      <audio ref={ttsAudioRef} preload="auto" playsInline style={{ display: "none" }} />
      {customMusicUrl ? (
        <audio
          ref={bgAudioRef}
          src={customMusicUrl}
          loop
          preload="auto"
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            // For draws longer than 2:54, seamlessly loop the driving orchestral section (0:16 -> 2:36)
            if (isPlaying && el.duration > 155 && el.currentTime >= 156) {
              el.currentTime = 16;
            }
          }}
        />
      ) : null}
      {isTheaterMode ? (
        <div
          ref={theaterRef}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            background: "radial-gradient(ellipse at center, #0e3822 0%, #041009 68%, #020805 100%)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "20px 32px",
            overflow: "hidden",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "2px solid rgba(217, 180, 74, 0.55)", paddingBottom: 12 }}>
            <div>
              <div style={{ color: "#f2d16b", fontWeight: 900, letterSpacing: 2, fontSize: 13 }}>
                THE Q CLUB PASIGHAT • LIVE TOURNAMENT DRAW {isDemoPreview ? "• DEMO" : ""}
              </div>
              <div style={{ fontSize: "clamp(22px, 2.8vw, 36px)", fontWeight: 950 }}>{tournament?.name || "Tournament Draw"}</div>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <span style={{ padding: "6px 14px", borderRadius: 999, background: "#123522", border: "1px solid #d9b44a", fontWeight: 800, color: "#7df0ad" }}>
                {remainingBalls.length} REMAINING
              </span>
              {displayOnly ? (
                <button
                  className="btn"
                  onClick={() => {
                    setSoundEnabled(true);
                    if (bgAudioRef.current) {
                      bgAudioRef.current.volume = 0.55;
                      bgAudioRef.current.play().catch(() => {});
                    }
                    speakBroadcastAnnouncement("Welcome to The Q Club Snooker Open Championship at Pasighat! Let the official draw begin!", true, bgAudioRef.current, ttsAudioRef.current);
                  }}
                >
                  🔊 Enable TV Audio
                </button>
              ) : null}
              {!displayOnly ? (
                <button className="btn" onClick={closeTheaterFullscreen}>✕ Exit Full Screen</button>
              ) : null}
            </div>
          </div>

          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 28, minHeight: 0, padding: "12px 0" }}>
            {ceremonyPhase === "intro" ? (
              <div style={{ textAlign: "center", maxWidth: 980, padding: 36, borderRadius: 24, border: "3px solid #f2d16b", background: "radial-gradient(circle, rgba(22,61,40,0.92), rgba(7,22,14,0.96))", boxShadow: "0 0 60px rgba(242, 209, 107, 0.35)" }}>
                <div style={{ fontSize: 16, letterSpacing: 4, fontWeight: 900, color: "#7df0ad" }}>WELCOME TO</div>
                <div style={{ fontSize: "clamp(32px, 5vw, 66px)", fontWeight: 950, marginTop: 12, lineHeight: 1.1, background: "linear-gradient(135deg, #ffffff, #f2d16b)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
                  THE Q CLUB SNOOKER OPEN CHAMPIONSHIP
                </div>
                <div style={{ fontSize: "clamp(18px, 2.2vw, 28px)", fontWeight: 800, color: "#f2d16b", marginTop: 12, letterSpacing: 2 }}>
                  PASIGHAT • OFFICIAL DRAW OF LOTS
                </div>
              </div>
            ) : ceremonyPhase === "swirl" || !latestRevealed ? (
              (session?.drawMode === "knockout" || drawMode === "knockout") && session?.fixtures?.length ? (
                <BlackBallDrawCanvas
                  session={session}
                  isPlaying={isPlaying}
                  isPaused={isPaused}
                  soundEnabled={soundEnabled}
                  onCeremonyComplete={() => setCeremonyPhase("reveal")}
                />
              ) : (
                <div style={{ textAlign: "center" }}>
                  <canvas ref={canvasRef} width={460} height={460} style={{ width: "min(62vh, 480px)", height: "min(62vh, 480px)" }} />
                </div>
              )
            ) : latestClash ? (
              <div style={{ width: "100%", maxWidth: 1360, display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 24 }}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <div style={{ width: "min(28vw, 380px)", height: "min(56vh, 500px)", borderRadius: 20, overflow: "hidden", border: "3px solid #f2d16b", boxShadow: "0 0 42px rgba(242, 209, 107, 0.35)", background: "#081911" }}>
                    <PlayerMediaFrame player={latestClash.p1} fallbackSize={72} />
                  </div>
                  <div style={{ marginTop: 12, fontSize: "clamp(26px, 3.2vw, 46px)", fontWeight: 950, textShadow: "0 2px 14px #000" }}>
                    {latestClash.p1.playerName}
                  </div>
                  <div style={{ color: "#7df0ad", fontWeight: 800, fontSize: 16 }}>
                    {latestClash.groupName} • Slot {latestClash.p1.slotIndex}
                  </div>
                </div>

                <div style={{ textAlign: "center" }}>
                  <div style={{ fontSize: 13, letterSpacing: 2, fontWeight: 900, color: "#d9b44a", marginBottom: 6 }}>
                    {latestClash.groupName.toUpperCase()} CLASH
                  </div>
                  <div style={{ fontSize: "clamp(54px, 7vw, 96px)", fontWeight: 950, lineHeight: 1, background: "linear-gradient(135deg, #f2d16b, #ff8c00)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", filter: "drop-shadow(0 0 22px rgba(242,209,107,0.45))" }}>
                    VS
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <div style={{ width: "min(28vw, 380px)", height: "min(56vh, 500px)", borderRadius: 20, overflow: "hidden", border: "3px solid #f2d16b", boxShadow: "0 0 42px rgba(242, 209, 107, 0.35)", background: "#081911" }}>
                    <PlayerMediaFrame player={latestClash.p2} fallbackSize={72} />
                  </div>
                  <div style={{ marginTop: 12, fontSize: "clamp(26px, 3.2vw, 46px)", fontWeight: 950, textShadow: "0 2px 14px #000" }}>
                    {latestClash.p2.playerName}
                  </div>
                  <div style={{ color: "#7df0ad", fontWeight: 800, fontSize: 16 }}>
                    {latestClash.groupName} • Slot {latestClash.p2.slotIndex}
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
                <div style={{ fontSize: 14, color: "#f2d16b", fontWeight: 900, letterSpacing: 2, marginBottom: 10 }}>
                  SPOTLIGHT REVEAL • DRAW #{latestRevealed.drawPosition}
                </div>
                <div style={{ width: "min(34vw, 420px)", height: "min(56vh, 500px)", borderRadius: 22, overflow: "hidden", border: "4px solid #f2d16b", boxShadow: "0 0 50px rgba(242, 209, 107, 0.4)", background: "#081911" }}>
                  <PlayerMediaFrame player={latestRevealed} fallbackSize={64} />
                </div>
                <div style={{ marginTop: 14, fontSize: "clamp(30px, 4vw, 54px)", fontWeight: 950 }}>{latestRevealed.playerName}</div>
                <div style={{ color: "#7df0ad", fontWeight: 800, fontSize: 20 }}>
                  {latestRevealed.groupName} • Slot {latestRevealed.slotIndex}
                </div>
              </div>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, borderTop: "1px solid rgba(217, 180, 74, 0.35)", paddingTop: 12 }}>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {(session?.groups || manualGroups).map((g) => {
                const count = revealedAllocations.filter((a) => a.groupName === g.name).length;
                return (
                  <span key={g.name} style={{ padding: "6px 12px", borderRadius: 10, background: "#0b2417", border: "1px solid #355943", fontWeight: 800 }}>
                    <span style={{ color: "#f2d16b" }}>{g.name}:</span> {count}/{g.capacity}
                  </span>
                );
              })}
            </div>
            {!displayOnly ? (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn" onClick={() => setSoundEnabled((v) => !v)}>{soundEnabled ? "🔊 Music On" : "🔇 Muted"}</button>
                <button className="btn" onClick={() => setIsPaused((p) => !p)} disabled={!isPlaying}>{isPaused ? "▶️ Resume" : "⏸️ Pause"}</button>
                <button className="btn" onClick={() => { setCeremonyPhase("reveal"); setRevealedCount((c) => Math.min((session?.drawOrder?.length || 0), c + 1)); if (soundEnabled) playRevealFanfare(audioRef, revealedCount); }} disabled={!session?.drawOrder}>⏭️ Next</button>
                <button className="btn" onClick={() => { setRevealedCount(0); setCeremonyPhase("swirl"); setIsPaused(false); setIsPlaying(true); }} disabled={!session?.drawOrder}>🔁 Replay</button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      <div style={{ maxWidth: 1320, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16, borderBottom: "1px solid #294735", paddingBottom: 16 }}>
          <div>
            <div style={{ color: "#d9b44a", fontWeight: 800, letterSpacing: 1.5, fontSize: 13 }}>
              THE Q CLUB PASIGHAT • OFFICIAL DRAW OF LOTS {isDemoPreview ? "• DEMO TWIRL PREVIEW" : ""}
            </div>
            <h1 style={{ margin: "4px 0 0", fontSize: "clamp(24px, 3vw, 38px)" }}>{tournament?.name || "Tournament Draw"}</h1>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <a
              className="btn secondary"
              href={`/tournament-draw-display?id=${encodeURIComponent(selectedTournamentId)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              📺 Open TV Display
            </a>
            <button className="btn primary" onClick={openTheaterFullscreen}>
              🎬 Full-Screen Here
            </button>
            <button className="btn" onClick={() => setSoundEnabled((v) => !v)}>
              {soundEnabled ? "🔊 Music & SFX On" : "🔇 Muted"}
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
              <button className="btn primary" onClick={handleExecuteDraw}>🎲 Start Cryptographic Draw</button>
              <button className="btn" onClick={handleTestDramaticTwirl}>🎬 Test Dramatic Twirl (With Photos)</button>
              <label className="btn" style={{ cursor: "pointer", margin: 0 }}>
                🎵 {customMusicName ? `Music: ${customMusicName.slice(0, 14)}` : "Load Custom MP3"}
                <input
                  type="file"
                  accept="audio/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (customMusicUrl) URL.revokeObjectURL(customMusicUrl);
                    setCustomMusicUrl(URL.createObjectURL(file));
                    setCustomMusicName(file.name);
                  }}
                />
              </label>
              <button className="btn" onClick={() => setIsPaused((p) => !p)} disabled={!isPlaying}>
                {isPaused ? "▶️ Resume Animation" : "⏸️ Pause Animation"}
              </button>
              <button className="btn" onClick={() => { setRevealedCount((c) => Math.min((session?.drawOrder?.length || 0), c + 1)); if (soundEnabled) playRevealFanfare(audioRef, revealedCount); }} disabled={!session?.drawOrder}>
                ⏭️ Draw Next Player
              </button>
              <button className="btn" onClick={() => { setRevealedCount(0); setIsPaused(false); setIsPlaying(true); }} disabled={!session?.drawOrder}>
                🔁 Replay Presentation
              </button>
              <button className="btn" onClick={handleLockDraw} disabled={!session || isDemoPreview || session.status === "locked"}>
                🔒 Lock Draw & Reveal Proof
              </button>
            </div>

            {session && !isDemoPreview ? (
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

        <section style={{ display: "grid", gridTemplateColumns: "minmax(340px, 460px) 1fr", gap: 24, marginTop: 24, alignItems: "start" }}>
          <div style={{ borderRadius: 18, border: "2px solid #d9b44a", background: "#081911", padding: 20, textAlign: "center", boxShadow: "0 0 36px rgba(217, 180, 74, 0.14)" }}>
            <div style={{ fontWeight: 900, color: "#d9b44a", letterSpacing: 1, marginBottom: 10 }}>
              VIRTUAL DRAW BUCKET • {remainingBalls.length} REMAINING
            </div>
            {!isTheaterMode ? (
              (session?.drawMode === "knockout" || drawMode === "knockout") && session?.fixtures?.length ? (
                <BlackBallDrawCanvas
                  session={session}
                  isPlaying={isPlaying}
                  isPaused={isPaused}
                  soundEnabled={soundEnabled}
                  onCeremonyComplete={() => setCeremonyPhase("reveal")}
                />
              ) : (
                <canvas ref={canvasRef} width={400} height={400} style={{ width: "100%", maxWidth: 400, height: "auto" }} />
              )
            ) : null}

            {latestRevealed ? (
              <div style={{ marginTop: 16, padding: 18, borderRadius: 16, background: "linear-gradient(135deg, #163d28, #0b2115)", border: "2px solid #f2d16b", boxShadow: "0 0 28px rgba(242, 209, 107, 0.25)" }}>
                <div style={{ fontSize: 12, color: "#f2d16b", fontWeight: 900, letterSpacing: 1.4 }}>
                  SPOTLIGHT REVEAL • DRAW #{latestRevealed.drawPosition}
                </div>
                <div style={{ display: "flex", justifyContent: "center", marginTop: 12 }}>
                  <PlayerPortrait name={latestRevealed.playerName} photoUrl={latestRevealed.photoUrl} size={136} border="4px solid #f2d16b" />
                </div>
                <div style={{ fontSize: 30, fontWeight: 950, marginTop: 10 }}>{latestRevealed.playerName}</div>
                <div style={{ fontSize: 16, color: "#7df0ad", fontWeight: 800, marginTop: 4 }}>
                  {latestRevealed.groupName} • Slot {latestRevealed.slotIndex}
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 14, color: "#9fb3a6" }}>Waiting for dramatic draw reveal…</div>
            )}

            {latestClash ? (
              <div style={{ marginTop: 14, padding: 14, borderRadius: 14, background: "#122b1d", border: "1px solid #d9b44a" }}>
                <div style={{ fontSize: 11, color: "#d9b44a", fontWeight: 900, letterSpacing: 1.2 }}>
                  HEAD-TO-HEAD CLASH • {latestClash.groupName}
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-around", gap: 10, marginTop: 10 }}>
                  <div style={{ textAlign: "center" }}>
                    <PlayerPortrait name={latestClash.p1.playerName} photoUrl={latestClash.p1.photoUrl} size={74} />
                    <div style={{ fontWeight: 800, marginTop: 6 }}>{latestClash.p1.playerName}</div>
                  </div>
                  <div style={{ fontSize: 26, fontWeight: 950, color: "#f2d16b" }}>VS</div>
                  <div style={{ textAlign: "center" }}>
                    <PlayerPortrait name={latestClash.p2.playerName} photoUrl={latestClash.p2.photoUrl} size={74} />
                    <div style={{ fontWeight: 800, marginTop: 6 }}>{latestClash.p2.playerName}</div>
                  </div>
                </div>
              </div>
            ) : null}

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
                    <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
                      {members.map((m, idx) => (
                        <div key={m.playerId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 8px", borderRadius: 8, background: "#0e261a" }}>
                          <span style={{ color: "#9fb3a6", fontWeight: 800, width: 18 }}>{idx + 1}.</span>
                          <PlayerPortrait name={m.playerName} photoUrl={m.photoUrl} size={34} border="1px solid #d9b44a" />
                          <strong style={{ fontSize: 15 }}>
                            {m.playerName} {m.seedRank ? <span style={{ color: "#d9b44a" }}>(#{m.seedRank})</span> : null}
                          </strong>
                        </div>
                      ))}
                    </div>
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
                    const playerById = new Map((session.drawOrder || []).map((a) => [a.playerId, a]));
                    const gFixtures = (session.fixtures || []).filter((f) => f.groupName === g.name);
                    if (gFixtures.length === 0) return null;
                    return (
                      <div key={g.name} style={{ borderRadius: 10, border: "1px solid #355943", background: "#0e261a", padding: 12 }}>
                        <div style={{ fontWeight: 800, color: "#7df0ad", marginBottom: 8 }}>{g.name} Matches</div>
                        <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
                          {gFixtures.map((f, idx) => {
                            const p1 = f.player1Id ? playerById.get(f.player1Id) : null;
                            const p2 = f.player2Id ? playerById.get(f.player2Id) : null;
                            return (
                              <div key={idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 8, background: "#07170f" }}>
                                <span style={{ color: "#9fb3a6", display: "inline-flex", alignItems: "center", gap: 6 }}>
                                  <span>R{f.roundNumber} M{f.matchNumber}</span>
                                  {!f.isBye && f.tableNumber ? (
                                    <span style={{ padding: "2px 6px", borderRadius: 6, fontSize: 11, fontWeight: 900, background: f.tableNumber === "T1" ? "#3b2f0b" : "#0e3321", color: f.tableNumber === "T1" ? "#f2d16b" : "#7df0ad", border: "1px solid currentColor" }}>
                                      {f.tableNumber}
                                    </span>
                                  ) : null}
                                </span>
                                {f.isBye ? (
                                  <strong style={{ color: "#9fb3a6" }}>
                                    {(p1 || p2)?.playerName || "Player"} (BYE)
                                  </strong>
                                ) : (
                                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                                    <PlayerPortrait name={p1?.playerName || f.player1Id} photoUrl={p1?.photoUrl} size={28} border="1px solid #d9b44a" />
                                    <strong>{p1?.playerName || f.player1Id}</strong>
                                    <span style={{ color: "#f2d16b", fontWeight: 900 }}>VS</span>
                                    <strong>{p2?.playerName || f.player2Id}</strong>
                                    <PlayerPortrait name={p2?.playerName || f.player2Id} photoUrl={p2?.photoUrl} size={28} border="1px solid #d9b44a" />
                                  </div>
                                )}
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
