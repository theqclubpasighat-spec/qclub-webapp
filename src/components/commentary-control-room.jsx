import React, { useEffect, useRef, useState } from "react";

export function CommentaryControlRoomPage({ admin = false, staffAdmin = false }) {
  const [settings, setSettings] = useState({
    enabled: false,
    emergency_mute: false,
    commentator_mode: "both",
    style: "balanced",
    language: "en",
    destination: "both",
    captions_enabled: true,
    master_volume: 0.85,
    commentary_volume: 0.9,
    daily_budget_usd: 2.0,
    spent_today_usd: 0.0,
  });
  const [history, setHistory] = useState([]);
  const [tableKey, setTableKey] = useState("t1");
  const [customText, setCustomText] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const audioRef = useRef(null);
  const audioQueueRef = useRef([]);
  const playingRef = useRef(false);

  function authHeaders() {
    let token = "";
    try {
      token = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    } catch {}
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    };
  }

  async function refreshState() {
    try {
      const res = await fetch("/api/snooker/v1/commentary/state", { cache: "no-store" });
      const payload = await res.json();
      if (payload?.ok) {
        if (payload.settings) setSettings(payload.settings);
        if (Array.isArray(payload.history)) setHistory(payload.history);
      }
    } catch {}
  }

  useEffect(() => {
    refreshState();
    const timer = window.setInterval(refreshState, 4000);
    return () => window.clearInterval(timer);
  }, []);

  function playNextInQueue() {
    if (playingRef.current || settings.emergency_mute) return;
    const nextUrl = audioQueueRef.current.shift();
    if (!nextUrl || !audioRef.current) return;
    playingRef.current = true;
    const el = audioRef.current;
    el.src = nextUrl;
    el.volume = Math.max(0, Math.min(1, Number(settings.master_volume || 0.85) * Number(settings.commentary_volume || 0.9)));
    const done = () => {
      playingRef.current = false;
      playNextInQueue();
    };
    el.onended = done;
    el.onerror = done;
    el.play().catch(done);
  }

  function enqueueAudio(url) {
    if (!url || settings.emergency_mute) return;
    audioQueueRef.current.push(url);
    playNextInQueue();
  }

  async function updateSettings(patch) {
    setBusy(true);
    try {
      const res = await fetch("/api/snooker/v1/commentary/settings", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(patch),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || "Update failed");
      setSettings(payload.settings);
      setStatusMsg("Commentary settings saved.");
    } catch (err) {
      setStatusMsg(String(err.message || err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEmergencyMute() {
    const nextMute = !settings.emergency_mute;
    if (nextMute && audioRef.current) {
      try {
        audioRef.current.pause();
        audioQueueRef.current = [];
        playingRef.current = false;
      } catch {}
    }
    try {
      const res = await fetch("/api/snooker/v1/commentary/mute", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ muted: nextMute }),
      });
      const payload = await res.json();
      if (payload?.ok && payload.settings) setSettings(payload.settings);
      setStatusMsg(nextMute ? "🔇 EMERGENCY MUTE ACTIVE" : "🔊 Commentary unmuted");
    } catch {}
  }

  async function triggerManual(manualType, text = "") {
    setBusy(true);
    setStatusMsg("Generating AI broadcast commentary...");
    // Unlock audio element synchronously on click
    if (audioRef.current) {
      try {
        audioRef.current.muted = false;
      } catch {}
    }
    try {
      const res = await fetch("/api/snooker/v1/commentary/manual", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ tableKey, manualType, customText: text }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || "Announcement failed");
      if (payload.audioUrl) enqueueAudio(payload.audioUrl);
      setStatusMsg(payload.scriptText || "Announcement queued.");
      if (manualType === "CUSTOM") setCustomText("");
      refreshState();
    } catch (err) {
      setStatusMsg(String(err.message || err));
    } finally {
      setBusy(false);
    }
  }

  if (!admin && !staffAdmin) {
    return (
      <main style={{ minHeight: "100vh", background: "#06120c", color: "#fff", padding: 32 }}>
        <h1>Staff / Admin Authorization Required</h1>
        <p>Please sign in via Staff / Admin Console to operate the AI Commentary Control Room.</p>
      </main>
    );
  }

  return (
    <main style={{ minHeight: "100vh", background: "#06120c", color: "#f6f2e8", padding: "24px 20px 60px", fontFamily: "Inter, system-ui, sans-serif" }}>
      <audio ref={audioRef} preload="auto" playsInline style={{ display: "none" }} />
      <div style={{ maxWidth: 1180, margin: "0 auto" }}>
        <header style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 16, borderBottom: "2px solid #d9b44a", paddingBottom: 14 }}>
          <div>
            <div style={{ fontSize: 12, letterSpacing: "0.14em", color: "#d9b44a", fontWeight: 800 }}>THE Q CLUB PASIGHAT • BROADCAST AUDIO</div>
            <h1 style={{ margin: "6px 0 0", fontSize: 28, fontWeight: 950 }}>🎙️ AI Commentary Control Room</h1>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <button
              className={`btn ${settings.enabled ? "primary" : ""}`}
              disabled={busy}
              onClick={() => updateSettings({ enabled: !settings.enabled })}
            >
              {settings.enabled ? "🟢 AI Commentary: ON" : "⚪ AI Commentary: OFF"}
            </button>
            <button
              className="btn"
              style={{
                background: settings.emergency_mute ? "#dc2626" : "#143d27",
                borderColor: settings.emergency_mute ? "#fca5a5" : "#d9b44a",
                color: "#fff",
                fontWeight: 900,
              }}
              onClick={toggleEmergencyMute}
            >
              {settings.emergency_mute ? "🔇 MUTED (Click to Unmute)" : "🛑 Emergency Mute"}
            </button>
          </div>
        </header>

        {statusMsg ? (
          <div style={{ marginTop: 14, padding: "10px 14px", borderRadius: 10, background: "#0d2619", border: "1px solid #355943", color: "#fde68a", fontSize: 13, fontWeight: 700 }}>
            {statusMsg}
          </div>
        ) : null}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, marginTop: 18 }}>
          <section style={{ padding: 18, borderRadius: 14, border: "1px solid #294735", background: "#0a1d14" }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 16, color: "#fde68a" }}>Commentators, Style &amp; Language</h2>
            <div style={{ display: "grid", gap: 10 }}>
              <label style={{ fontSize: 13 }}>
                Commentator Selection
                <select value={settings.commentator_mode} onChange={(e) => updateSettings({ commentator_mode: e.target.value })} style={{ width: "100%", padding: 8, marginTop: 4 }}>
                  <option value="both">Both (Analyst A + Presenter B)</option>
                  <option value="a">Commentator A Only (Calm Analyst)</option>
                  <option value="b">Commentator B Only (Energetic Presenter)</option>
                </select>
              </label>
              <label style={{ fontSize: 13 }}>
                Commentary Style
                <select value={settings.style} onChange={(e) => updateSettings({ style: e.target.value })} style={{ width: "100%", padding: 8, marginTop: 4 }}>
                  <option value="balanced">Balanced (Analysis + Energy)</option>
                  <option value="professional">Professional (Technical)</option>
                  <option value="entertainment">Entertainment (High Energy)</option>
                </select>
              </label>
              <label style={{ fontSize: 13 }}>
                Language
                <select value={settings.language} onChange={(e) => updateSettings({ language: e.target.value })} style={{ width: "100%", padding: 8, marginTop: 4 }}>
                  <option value="en">English</option>
                  <option value="hi">Hindi / Hinglish</option>
                </select>
              </label>
              <label style={{ fontSize: 13 }}>
                Audio Destination
                <select value={settings.destination} onChange={(e) => updateSettings({ destination: e.target.value })} style={{ width: "100%", padding: 8, marginTop: 4 }}>
                  <option value="both">Both (Club Speakers + Livestream)</option>
                  <option value="club">Club Speakers Only</option>
                  <option value="livestream">Livestream Only</option>
                </select>
              </label>
            </div>
          </section>

          <section style={{ padding: 18, borderRadius: 14, border: "1px solid #294735", background: "#0a1d14" }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 16, color: "#fde68a" }}>Audio Output, Captions &amp; Budget</h2>
            <div style={{ display: "grid", gap: 10 }}>
              <label style={{ fontSize: 13 }}>
                Master Volume ({Math.round(Number(settings.master_volume || 0) * 100)}%)
                <input type="range" min="0" max="1" step="0.05" value={settings.master_volume} onChange={(e) => updateSettings({ master_volume: Number(e.target.value) })} style={{ width: "100%" }} />
              </label>
              <label style={{ fontSize: 13 }}>
                Commentary Volume ({Math.round(Number(settings.commentary_volume || 0) * 100)}%)
                <input type="range" min="0" max="1" step="0.05" value={settings.commentary_volume} onChange={(e) => updateSettings({ commentary_volume: Number(e.target.value) })} style={{ width: "100%" }} />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={Boolean(settings.captions_enabled)} onChange={(e) => updateSettings({ captions_enabled: e.target.checked })} />
                Show Live Commentary Captions on TV &amp; Overlay
              </label>
              <div style={{ fontSize: 12, color: "#9fb3a6", padding: "8px 10px", borderRadius: 8, background: "#0f291c" }}>
                Daily AI Spend: <strong>${Number(settings.spent_today_usd || 0).toFixed(3)}</strong> / ${Number(settings.daily_budget_usd || 2).toFixed(2)} limit
              </div>
              <button className="btn primary" disabled={busy} onClick={() => triggerManual("TEST_VOICE", "Welcome to The Q Club Pasighat! Audio check for Commentator A and Commentator B is crystal clear!")}>
                🔊 Test Two-Commentator Voice Output
              </button>
            </div>
          </section>

          <section style={{ padding: 18, borderRadius: 14, border: "1px solid #294735", background: "#0a1d14" }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 16, color: "#fde68a" }}>Manual Broadcast Callouts</h2>
            <label style={{ fontSize: 13, display: "block", marginBottom: 10 }}>
              Target Match / Feed
              <select value={tableKey} onChange={(e) => setTableKey(e.target.value)} style={{ width: "100%", padding: 8, marginTop: 4 }}>
                <option value="t1">Table 1 (T1)</option>
                <option value="t2">Table 2 (T2)</option>
                <option value="tournament">Tournament-Wide</option>
              </select>
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <button className="btn" disabled={busy} onClick={() => triggerManual("INTRODUCE_PLAYERS")}>Introduce Players</button>
              <button className="btn" disabled={busy} onClick={() => triggerManual("MATCH_START")}>Match Start</button>
              <button className="btn" disabled={busy} onClick={() => triggerManual("ANNOUNCE_BREAK")}>Announce Break</button>
              <button className="btn" disabled={busy} onClick={() => triggerManual("FRAME_WINNER")}>Frame Winner</button>
              <button className="btn" disabled={busy} onClick={() => triggerManual("MATCH_WINNER")}>Match Winner</button>
              <button className="btn" disabled={busy} onClick={() => triggerManual("TOURNAMENT_STANDINGS")}>Standings</button>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <input
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="Custom administrator announcement..."
                style={{ flex: 1, padding: 8 }}
              />
              <button className="btn primary" disabled={busy || !customText.trim()} onClick={() => triggerManual("CUSTOM", customText.trim())}>
                Speak
              </button>
            </div>
          </section>
        </div>

        <section style={{ marginTop: 20, padding: 18, borderRadius: 14, border: "1px solid #294735", background: "#0a1d14" }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 16, color: "#fde68a" }}>Commentary History (Latest 20)</h2>
          {history.length === 0 ? (
            <div style={{ fontSize: 13, color: "#9fb3a6" }}>No commentary announcements recorded yet.</div>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {history.map((h) => (
                <div key={h.id} style={{ padding: "10px 12px", borderRadius: 10, background: "#0f291c", border: "1px solid #294735", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <div style={{ fontSize: 11, color: "#d9b44a", fontWeight: 800 }}>
                      [{String(h.table_key || "").toUpperCase()}] • {h.speaker} • {h.event_type} • {h.audio_status}/{h.playback_status}
                    </div>
                    <div style={{ fontSize: 14, marginTop: 3 }}>{h.script_text}</div>
                  </div>
                  <div style={{ fontSize: 11, color: "#9fb3a6" }}>
                    {h.created_at ? new Date(h.created_at).toLocaleTimeString() : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
