import React, { useEffect, useMemo, useRef, useState } from "react";

/**
 * Black Ball Draw Engine (HTML5 Canvas 2D Physics & Broadcast Presentation)
 *
 * Strictly a presentation layer over an already-committed cryptographic draw session.
 * Never decides pairings on the client — reads `session.fixtures` & `session.participantSnapshot`.
 */
export function BlackBallDrawCanvas({
  session,
  isPlaying,
  isPaused,
  soundEnabled,
  onPairRevealed,
  onCeremonyComplete,
}) {
  const canvasRef = useRef(null);
  const audioCtxRef = useRef(null);
  const imageCacheRef = useRef(new Map());

  const participantsById = useMemo(() => {
    const map = new Map();
    for (const p of session?.participantSnapshot || []) {
      map.set(p.id, p);
    }
    return map;
  }, [session?.participantSnapshot]);

  // Extract official Round 1 competitive pairings (and byes) from the committed draw
  const { pairings, byePlayers } = useMemo(() => {
    const fixtures = (session?.fixtures || []).filter((f) => Number(f.roundNumber || 1) === 1);
    const competitive = fixtures.filter((f) => !f.isBye && f.player1Id && f.player2Id);
    const byes = fixtures
      .filter((f) => f.isBye && (f.player1Id || f.player2Id))
      .map((f) => participantsById.get(f.player1Id || f.player2Id))
      .filter(Boolean);
    return { pairings: competitive, byePlayers: byes };
  }, [session?.fixtures, participantsById]);

  const [strikeIndex, setStrikeIndex] = useState(0);
  const [stage, setStage] = useState("intro"); // intro | rack | strike | scatter | vs | complete
  const [currentVs, setCurrentVs] = useState(null);

  // Preload player photos for Canvas rendering
  useEffect(() => {
    for (const p of session?.participantSnapshot || []) {
      const url = p?.photoUrl || p?.photo;
      if (!url || imageCacheRef.current.has(url)) continue;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      imageCacheRef.current.set(url, img);
    }
  }, [session?.participantSnapshot]);

  function playBreakSound() {
    if (!soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtxRef.current) audioCtxRef.current = new Ctx();
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const t = ctx.currentTime;
      // Crisp cue-ball break click + low thud
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(950, t);
      osc.frequency.exponentialRampToValueAtTime(140, t + 0.14);
      gain.gain.setValueAtTime(0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    } catch {
      // Ignore audio errors on restricted TVs
    }
  }

  // Reset when a new play starts
  useEffect(() => {
    if (!isPlaying) return;
    setStrikeIndex(0);
    setCurrentVs(null);
    setStage("intro");
  }, [isPlaying, session?.id]);

  // Sequence controller: intro -> (rack -> strike -> scatter -> vs) x pairings -> complete
  useEffect(() => {
    if (!isPlaying || isPaused || pairings.length === 0) return;

    if (stage === "intro") {
      const t = window.setTimeout(() => setStage("rack"), 1800);
      return () => window.clearTimeout(t);
    }
    if (stage === "rack") {
      const t = window.setTimeout(() => {
        playBreakSound();
        setStage("strike");
      }, 900);
      return () => window.clearTimeout(t);
    }
    if (stage === "strike") {
      const t = window.setTimeout(() => setStage("scatter"), 450);
      return () => window.clearTimeout(t);
    }
    if (stage === "scatter") {
      const pair = pairings[strikeIndex];
      const t = window.setTimeout(() => {
        const p1 = participantsById.get(pair.player1Id) || { id: pair.player1Id, name: pair.player1Id };
        const p2 = participantsById.get(pair.player2Id) || { id: pair.player2Id, name: pair.player2Id };
        setCurrentVs({ matchNumber: strikeIndex + 1, p1, p2, fixture: pair });
        setStage("vs");
        if (typeof onPairRevealed === "function") onPairRevealed(strikeIndex, pair, p1, p2);
      }, 1750);
      return () => window.clearTimeout(t);
    }
    if (stage === "vs") {
      const t = window.setTimeout(() => {
        if (strikeIndex + 1 < pairings.length) {
          setStrikeIndex((i) => i + 1);
          setCurrentVs(null);
          setStage("rack");
        } else {
          setStage("complete");
          if (typeof onCeremonyComplete === "function") onCeremonyComplete();
        }
      }, 2800);
      return () => window.clearTimeout(t);
    }
  }, [isPlaying, isPaused, stage, strikeIndex, pairings, participantsById]);

  // Remaining players in the rack (previously selected & bye players are completely removed)
  const remainingPlayers = useMemo(() => {
    const byeIds = new Set(byePlayers.map((b) => b.id));
    const usedIds = new Set();
    for (let i = 0; i < strikeIndex; i++) {
      const f = pairings[i];
      if (f?.player1Id) usedIds.add(f.player1Id);
      if (f?.player2Id) usedIds.add(f.player2Id);
    }
    return (session?.participantSnapshot || []).filter(
      (p) => p?.id && !byeIds.has(p.id) && !usedIds.has(p.id)
    );
  }, [session?.participantSnapshot, byePlayers, pairings, strikeIndex]);

  // Canvas 2D renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let animId = 0;
    let tick = 0;

    // Build deterministic initial rack positions for remainingPlayers
    const rackBalls = remainingPlayers.map((p, idx) => {
      const row = Math.floor((-1 + Math.sqrt(1 + 8 * idx)) / 2);
      const col = idx - (row * (row + 1)) / 2;
      const rx = 540 + row * 36;
      const ry = 230 + (col - row / 2) * 38;
      const angle = ((idx * 137.5) % 360) * (Math.PI / 180);
      return {
        player: p,
        x: rx,
        y: ry,
        vx: Math.cos(angle) * (4 + (idx % 3)),
        vy: Math.sin(angle) * (4 + (idx % 2)),
      };
    });

    function drawBall(x, y, r, color, label, img) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.stroke();

      if (img && img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r - 3, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, x - r + 3, y - r + 3, (r - 3) * 2, (r - 3) * 2);
        ctx.restore();
      } else if (label) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 11px Inter, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label.slice(0, 3).toUpperCase(), x, y);
      }
      ctx.restore();
    }

    function render() {
      tick += isPaused ? 0 : 1;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Mahogany rail + green baize snooker table
      ctx.fillStyle = "#3b1f0e";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#0e5a31";
      ctx.fillRect(24, 24, w - 48, h - 48);
      ctx.strokeStyle = "#d9b44a";
      ctx.lineWidth = 3;
      ctx.strokeRect(24, 24, w - 48, h - 48);

      // 6 pockets
      const pockets = [
        [32, 32],
        [w / 2, 28],
        [w - 32, 32],
        [32, h - 32],
        [w / 2, h - 28],
        [w - 32, h - 32],
      ];
      for (const [px, py] of pockets) {
        ctx.beginPath();
        ctx.arc(px, py, 16, 0, Math.PI * 2);
        ctx.fillStyle = "#050505";
        ctx.fill();
      }

      if (stage === "intro") {
        // Rolling black ball intro + Q Club branding
        const bx = Math.min(w / 2, 110 + tick * 6);
        drawBall(bx, h / 2, 46, "#111111", "8", null);
        ctx.fillStyle = "#f5dc86";
        ctx.font = "900 28px Inter, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("THE Q CLUB PASIGHAT • BLACK BALL DRAW", w / 2, 95);
      } else {
        // White cue ball + cue stick
        let cueX = 180;
        if (stage === "strike") cueX = 180 + Math.min(340, tick * 18);
        if (stage === "scatter" || stage === "vs") cueX = 520;
        drawBall(cueX, h / 2, 16, "#f8fafc", "", null);

        if (stage === "rack" || stage === "strike") {
          const stickOffset = stage === "rack" ? Math.sin(tick * 0.15) * 10 : Math.min(180, tick * 10);
          ctx.strokeStyle = "#e2b872";
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(40 + stickOffset, h / 2);
          ctx.lineTo(155 + stickOffset, h / 2);
          ctx.stroke();
        }

        // Remaining player red balls
        for (const b of rackBalls) {
          if (stage === "scatter") {
            b.x += b.vx;
            b.y += b.vy;
            if (b.x < 48 || b.x > w - 48) b.vx *= -1;
            if (b.y < 48 || b.y > h - 48) b.vy *= -1;
          }
          const img = imageCacheRef.current.get(b.player?.photoUrl || b.player?.photo);
          drawBall(b.x, b.y, 17, "#b91c1c", b.player?.name || "", img);
        }
      }

      animId = window.requestAnimationFrame(render);
    }

    animId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(animId);
  }, [stage, isPaused, remainingPlayers]);

  return (
    <div style={{ position: "relative", width: "100%", maxWidth: 880, margin: "0 auto" }}>
      <canvas
        ref={canvasRef}
        width={880}
        height={460}
        style={{ width: "100%", height: "auto", borderRadius: 16, border: "2px solid #d9b44a", display: "block" }}
      />

      {stage === "vs" && currentVs ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "rgba(4, 14, 9, 0.90)",
            borderRadius: 16,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            textAlign: "center",
          }}
        >
          <div style={{ color: "#d9b44a", fontWeight: 900, letterSpacing: "0.14em", fontSize: 14 }}>
            MATCH {currentVs.matchNumber} OFFICIAL DRAW
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 28, marginTop: 18, flexWrap: "wrap", justifyContent: "center" }}>
            <div style={{ fontSize: 28, fontWeight: 950, color: "#ffffff" }}>{currentVs.p1?.name}</div>
            <div style={{ fontSize: 24, fontWeight: 950, color: "#d9b44a" }}>VS</div>
            <div style={{ fontSize: 28, fontWeight: 950, color: "#ffffff" }}>{currentVs.p2?.name}</div>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 12, color: "#9fb3a6" }}>
        <span>Remaining in Rack: {remainingPlayers.length}</span>
        <span>Byes Auto-Advanced: {byePlayers.length}</span>
        <span>
          Strike {Math.min(strikeIndex + 1, Math.max(1, pairings.length))} / {Math.max(1, pairings.length)}
        </span>
      </div>
    </div>
  );
}
