import React, { useEffect, useState } from "react";
import { uploadProtectedFile, deleteProtectedFile } from "../lib/storage-client.js";

export function TvIntroVideosManager() {
  const [tvIntroVideos, setTvIntroVideos] = useState([]);
  const [hiddenTvVideoUrls, setHiddenTvVideoUrls] = useState([]);
  const [builtInVideos, setBuiltInVideos] = useState([]);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function loadAll() {
    try {
      const [stateRes, manifestRes] = await Promise.all([
        fetch("/api/snooker/v1/website/state", { cache: "no-store" }),
        fetch("/tv-videos/manifest.json", { cache: "no-store" }),
      ]);
      if (stateRes.ok) {
        const json = await stateRes.json().catch(() => null);
        if (json?.state) {
          setTvIntroVideos(Array.isArray(json.state.tvIntroVideos) ? json.state.tvIntroVideos : []);
          setHiddenTvVideoUrls(Array.isArray(json.state.hiddenTvVideoUrls) ? json.state.hiddenTvVideoUrls : []);
          setBaseUpdatedAt(json.updatedAt || "");
        }
      }
      if (manifestRes.ok) {
        const m = await manifestRes.json().catch(() => null);
        if (Array.isArray(m?.videos)) setBuiltInVideos(m.videos);
      }
    } catch {}
  }

  useEffect(() => {
    loadAll();
  }, []);

  function getAdminToken() {
    try {
      return (
        sessionStorage.getItem("qclub_admin_cms_token_v1") ||
        sessionStorage.getItem("qclub_admin_access_token_v2") ||
        ""
      );
    } catch {
      return "";
    }
  }

  async function savePatch(patch) {
    const token = getAdminToken();
    const freshRes = await fetch("/api/snooker/v1/website/state", { cache: "no-store" });
    const freshJson = freshRes.ok ? await freshRes.json().catch(() => null) : null;
    const latestRev = freshJson?.updatedAt || baseUpdatedAt;
    const res = await fetch("/api/snooker/v1/website/state", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify({
        baseUpdatedAt: latestRev,
        patch,
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload?.error) {
      throw new Error(payload?.error || "Failed to save video list. Please reload and try again.");
    }
    if (payload?.updatedAt) setBaseUpdatedAt(payload.updatedAt);
    if (payload?.state) {
      setTvIntroVideos(Array.isArray(payload.state.tvIntroVideos) ? payload.state.tvIntroVideos : []);
      setHiddenTvVideoUrls(Array.isArray(payload.state.hiddenTvVideoUrls) ? payload.state.hiddenTvVideoUrls : []);
    }
  }

  async function handleUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setStatus("Uploading video...");
    try {
      const uploaded = await uploadProtectedFile(file, "tv-intro-videos", getAdminToken());
      const title = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
      const entry = {
        id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
        name: title || "Intro Video",
        videoUrl: uploaded.url,
        videoPath: uploaded.path || "",
        createdAt: new Date().toISOString(),
      };
      const nextList = [...tvIntroVideos, entry];
      await savePatch({ tvIntroVideos: nextList });
      setTvIntroVideos(nextList);
      setStatus(`Uploaded "${entry.name}". It will play on /tv-profiles & /tv-pro within 30 seconds.`);
    } catch (err) {
      setStatus(String(err?.message || err || "Upload failed"));
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function handleDeleteCustom(vid, idx) {
    if (!window.confirm(`Delete "${vid.name || "this video"}" from /tv-profiles?`)) return;
    setBusy(true);
    setStatus("Deleting video...");
    try {
      if (vid.videoPath) {
        try { await deleteProtectedFile(vid.videoPath, getAdminToken()); } catch {}
      }
      const nextList = tvIntroVideos.filter((_, i) => i !== idx);
      await savePatch({ tvIntroVideos: nextList });
      setTvIntroVideos(nextList);
      setStatus(`Deleted "${vid.name}".`);
    } catch (err) {
      setStatus(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }

  async function handleHideBuiltIn(vid) {
    if (!window.confirm(`Remove "${vid.name}" from /tv-profiles?`)) return;
    setBusy(true);
    setStatus("Updating TV playlist...");
    try {
      const nextHidden = [...new Set([...hiddenTvVideoUrls, vid.videoUrl])];
      await savePatch({ hiddenTvVideoUrls: nextHidden });
      setHiddenTvVideoUrls(nextHidden);
      setStatus(`Removed "${vid.name}" from TV.`);
    } catch (err) {
      setStatus(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreBuiltIn() {
    setBusy(true);
    try {
      await savePatch({ hiddenTvVideoUrls: [] });
      setHiddenTvVideoUrls([]);
      setStatus("Restored all built-in club intro videos.");
    } catch (err) {
      setStatus(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }

  const visibleBuiltIn = builtInVideos.filter((v) => !hiddenTvVideoUrls.includes(v.videoUrl));

  return (
    <section className="card">
      <h2>TV Intro Videos (/tv-profiles &amp; /tv-pro)</h2>
      <p className="muted">
        Upload or delete intro videos here from your phone or laptop. The club TV picks up changes automatically within 30 seconds.
      </p>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 12 }}>
        <label
          style={{
            display: "inline-block",
            padding: "10px 16px",
            borderRadius: 10,
            background: "#d9b44a",
            color: "#09130d",
            fontWeight: 800,
            cursor: busy ? "wait" : "pointer",
          }}
        >
          {busy ? "Working..." : "+ Upload Intro Video (.mp4 / .webm / .mov)"}
          <input
            type="file"
            accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
            disabled={busy}
            style={{ display: "none" }}
            onChange={handleUpload}
          />
        </label>

        <a href="/tv-profiles" target="_blank" rel="noreferrer" style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid #355943", color: "#fff", textDecoration: "none", fontWeight: 700 }}>
          Open /tv-profiles ↗
        </a>
        <a href="/tv-pro" target="_blank" rel="noreferrer" style={{ padding: "10px 14px", borderRadius: 10, border: "1px solid #355943", color: "#fde68a", textDecoration: "none", fontWeight: 700 }}>
          Open /tv-pro ↗
        </a>

        {hiddenTvVideoUrls.length > 0 ? (
          <button type="button" disabled={busy} onClick={handleRestoreBuiltIn}>
            Restore {hiddenTvVideoUrls.length} Hidden Built-in Video(s)
          </button>
        ) : null}
      </div>

      {status ? (
        <div role="status" style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "#113322", color: "#7df0ad", fontWeight: 700 }}>
          {status}
        </div>
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginTop: 18 }}>
        {tvIntroVideos.map((vid, idx) => (
          <div key={vid.id || idx} style={{ padding: 10, borderRadius: 12, border: "1px solid #355943", background: "#0b1f15" }}>
            <video src={vid.videoUrl} controls muted style={{ width: "100%", height: 130, objectFit: "cover", borderRadius: 8, background: "#000" }} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8 }}>
              <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{vid.name || `Video ${idx + 1}`}</strong>
              <button type="button" disabled={busy} onClick={() => handleDeleteCustom(vid, idx)} style={{ background: "#7f1d1d", color: "#fff", border: "none", borderRadius: 8, padding: "6px 10px", cursor: "pointer", fontWeight: 700 }}>
                Delete
              </button>
            </div>
          </div>
        ))}

        {visibleBuiltIn.map((vid) => (
          <div key={vid.id || vid.videoUrl} style={{ padding: 10, borderRadius: 12, border: "1px solid #294735", background: "#0a1d14" }}>
            <video src={vid.videoUrl} controls muted style={{ width: "100%", height: 130, objectFit: "cover", borderRadius: 8, background: "#000" }} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8 }}>
              <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{vid.name}</strong>
              <button type="button" disabled={busy} onClick={() => handleHideBuiltIn(vid)} style={{ background: "#7f1d1d", color: "#fff", border: "none", borderRadius: 8, padding: "6px 10px", cursor: "pointer", fontWeight: 700 }}>
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
