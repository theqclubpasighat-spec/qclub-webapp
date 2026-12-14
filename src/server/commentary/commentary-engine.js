import { getSnookerRemainingPoints } from "../../lib/tournament-draw-helpers.js";

const VOICE_A = "Charon"; // Calm, authoritative snooker analyst
const VOICE_B = "Fenrir"; // Energetic, charismatic presenter

export function pcmL16ToWavBuffer(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

export function classifyCommentaryEvent({ snapshot = {}, tournamentHighBreak = 0, manualType = null }) {
  const evt = snapshot?.lastEvent || {};
  const eventType = manualType || String(evt.type || "").toUpperCase() || "SCORE_UPDATE";
  const p1Name = String(snapshot?.player1?.name || "Player 1").trim();
  const p2Name = String(snapshot?.player2?.name || "Player 2").trim();
  const s1 = Number(snapshot?.player1?.score || 0);
  const s2 = Number(snapshot?.player2?.score || 0);
  const f1 = Number(snapshot?.player1?.frames || 0);
  const f2 = Number(snapshot?.player2?.frames || 0);
  const activeSlot = Number(snapshot?.activePlayer || 1);
  const activeName = activeSlot === 1 ? p1Name : p2Name;
  const currentBreak = Number(snapshot?.currentBreak || 0);
  const matchHighBreak = Math.max(
    Number(snapshot?.player1?.highestBreak || 0),
    Number(snapshot?.player2?.highestBreak || 0),
    currentBreak
  );
  const remainingPts = getSnookerRemainingPoints(snapshot);
  const scoreDiff = Math.abs(s1 - s2);
  const snookersRequired = remainingPts > 0 && scoreDiff > remainingPts;

  const facts = {
    eventType,
    tableKey: String(snapshot?.tableKey || "t1").toLowerCase(),
    tournamentId: snapshot?.tournamentId || null,
    matchId: snapshot?.matchId || null,
    frameNumber: Number(snapshot?.currentFrame || 1),
    bestOfFrames: Number(snapshot?.bestOfFrames || 3),
    p1Name,
    p2Name,
    s1,
    s2,
    f1,
    f2,
    activeSlot,
    activeName,
    currentBreak,
    matchHighBreak,
    tournamentHighBreak: Number(tournamentHighBreak || 0),
    maxBreak: Math.max(currentBreak, matchHighBreak),
    remainingPts,
    snookersRequired,
    phase: snapshot?.phase || "RED",
    ball: evt?.ball || null,
    penalty: evt?.penalty ? Number(evt.penalty) : null,
    isFreeBall: Boolean(evt?.isFreeBall),
  };

  if (manualType) {
    return { priority: "HIGH", shouldCommentate: true, triggerReason: `MANUAL:${manualType}`, facts };
  }
  if (eventType === "UNDO_EVENT" || eventType === "CORRECTION_EVENT") {
    return { priority: "HIGH", shouldCommentate: false, triggerReason: "CANCEL_STALE", facts };
  }
  if (eventType === "MATCH_COMPLETED" || eventType === "FRAME_COMPLETED") {
    return { priority: "HIGH", shouldCommentate: true, triggerReason: eventType, facts };
  }
  if (snapshot?.phase === "RESPOT_BLACK" && eventType === "SHOT_POTTED") {
    return { priority: "HIGH", shouldCommentate: true, triggerReason: "RESPOT_BLACK", facts };
  }
  if (currentBreak >= 100 && eventType === "SHOT_POTTED") {
    return { priority: "HIGH", shouldCommentate: true, triggerReason: "CENTURY_BREAK", facts };
  }
  if (tournamentHighBreak > 0 && currentBreak > tournamentHighBreak && eventType === "SHOT_POTTED") {
    return { priority: "HIGH", shouldCommentate: true, triggerReason: "TOURNAMENT_HIGH_BREAK", facts };
  }
  if (eventType === "FOUL_COMMITTED") {
    const highFoul = Number(evt?.penalty || 4) >= 6 || snapshot?.lastFoul?.playAgain || snapshot?.phase === "FINAL_COLOURS";
    return {
      priority: highFoul ? "HIGH" : "MEDIUM",
      shouldCommentate: true,
      triggerReason: highFoul ? "CRITICAL_FOUL" : "FOUL",
      facts,
    };
  }
  if (eventType === "SHOT_POTTED") {
    if (currentBreak === 50 || (currentBreak > 50 && currentBreak - Number(evt?.points || 0) < 50)) {
      return { priority: "MEDIUM", shouldCommentate: true, triggerReason: "FIFTY_PLUS_BREAK", facts };
    }
    if (currentBreak === 25 || (currentBreak > 25 && currentBreak - Number(evt?.points || 0) < 25)) {
      return { priority: "MEDIUM", shouldCommentate: true, triggerReason: "BREAK_MILESTONE_25", facts };
    }
    if (evt?.isFreeBall) {
      return { priority: "MEDIUM", shouldCommentate: true, triggerReason: "FREE_BALL", facts };
    }
    return { priority: "LOW", shouldCommentate: false, triggerReason: "ROUTINE_POT", facts };
  }
  if (eventType === "PLAYER_CHANGE") {
    return { priority: "LOW", shouldCommentate: false, triggerReason: "ROUTINE_VISIT_END", facts };
  }
  return { priority: "LOW", shouldCommentate: false, triggerReason: eventType, facts };
}

export function validateCommentaryLines(lines = [], verifiedFacts = {}) {
  if (!Array.isArray(lines)) return [];
  const piiPattern = /(\+?\d[\d\s-]{8,}\d|[\w.+-]+@[\w-]+\.[\w.-]+)/gi;
  const bannedPattern = /\b(bet|betting|odds|gamble|idiot|stupid|trash|cheat)\b/gi;

  const cleaned = [];
  for (const item of lines.slice(0, 3)) {
    const speaker = item?.speaker === "A" || item?.speaker === "B" ? item.speaker : "A";
    let text = String(item?.text || "").replace(piiPattern, "[redacted]").replace(bannedPattern, "").replace(/\s+/g, " ").trim();
    if (!text) continue;

    // Rule-accuracy guards against hallucinated claims
    if (Number(verifiedFacts.maxBreak || 0) < 100 && /\bcentury\b/i.test(text)) {
      text = text.replace(/\bcentury\b/gi, "strong break");
    }
    if (!verifiedFacts.snookersRequired && /\bsnookers?\s+required\b/i.test(text)) {
      text = text.replace(/\bsnookers?\s+required\b/gi, "a challenging frame");
    }
    cleaned.push({ speaker, text: text.slice(0, 180) });
  }
  return cleaned;
}

export function buildFallbackCommentary(facts = {}, settings = {}) {
  const mode = settings?.commentator_mode || "both";
  const pickSpeaker = (pref) => (mode === "a" ? "A" : mode === "b" ? "B" : pref);
  const { p1Name, p2Name, s1, s2, f1, f2, activeName, currentBreak, frameNumber, penalty } = facts;

  if (facts.eventType === "MATCH_COMPLETED") {
    const winner = f1 >= f2 ? p1Name : p2Name;
    const lines = [
      { speaker: pickSpeaker("B"), text: `That seals it! ${winner} takes the match ${f1} frames to ${f2}!` },
      ...(mode === "both" ? [{ speaker: "A", text: "A composed performance throughout. Well deserved victory." }] : []),
    ];
    return validateCommentaryLines(lines, facts);
  }
  if (facts.eventType === "FRAME_COMPLETED") {
    return validateCommentaryLines(
      [{ speaker: pickSpeaker("A"), text: `Frame ${frameNumber} is in the books. Score stands at ${f1} to ${f2} between ${p1Name} and ${p2Name}.` }],
      facts
    );
  }
  if (facts.eventType === "FOUL_COMMITTED") {
    return validateCommentaryLines(
      [{ speaker: pickSpeaker("A"), text: `Foul called for ${penalty || 4} points. ${p1Name} ${s1}, ${p2Name} ${s2}.` }],
      facts
    );
  }
  if (currentBreak >= 50) {
    const lines = [
      { speaker: pickSpeaker("A"), text: `${activeName} brings up a superb break of ${currentBreak} with controlled cue-ball positioning.` },
      ...(mode === "both" ? [{ speaker: "B", text: `The crowd is loving this! ${activeName} is in full flow!` }] : []),
    ];
    return validateCommentaryLines(lines, facts);
  }
  return validateCommentaryLines(
    [{ speaker: pickSpeaker("B"), text: `${p1Name} leads ${s1} to ${s2} against ${p2Name} in Frame ${frameNumber}.` }],
    facts
  );
}

export async function generateCommentaryScript({
  facts,
  settings = {},
  customText = "",
  apiKey = process.env.GEMINI_API_KEY,
  fetchImpl = fetch,
}) {
  if (customText) {
    const mode = settings?.commentator_mode || "both";
    return validateCommentaryLines(
      [{ speaker: mode === "a" ? "A" : "B", text: customText }],
      facts
    );
  }
  if (!apiKey) {
    return buildFallbackCommentary(facts, settings);
  }

  const mode = settings?.commentator_mode || "both";
  const style = settings?.style || "balanced";
  const lang = settings?.language === "hi" ? "Hindi (natural conversational Hinglish/Hindi broadcast)" : "English";

  const speakerRule =
    mode === "a"
      ? 'Return 1 line with speaker "A" only.'
      : mode === "b"
        ? 'Return 1 line with speaker "B" only.'
        : 'Return 2 or 3 short conversational lines alternating between speaker "A" (calm, technical snooker analyst) and speaker "B" (energetic, warm presenter).';

  const prompt = `You are generating live snooker tournament broadcast commentary for The Q Club Pasighat.
Language: ${lang}. Style: ${style}.
${speakerRule}
STRICT RULES:
- Use ONLY the verified match facts below. Never invent breaks, fouls, or century claims.
- Keep each line concise (max 22 words), natural, respectful, and broadcast-ready.
- Return ONLY JSON array: [{"speaker":"A"|"B","text":"..."}]

Verified Facts: ${JSON.stringify(facts)}`;

  try {
    const res = await fetchImpl(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
        }),
      }
    );
    if (!res.ok) return buildFallbackCommentary(facts, settings);
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
    const parsed = JSON.parse(rawText);
    const validated = validateCommentaryLines(parsed, facts);
    return validated.length > 0 ? validated : buildFallbackCommentary(facts, settings);
  } catch {
    return buildFallbackCommentary(facts, settings);
  }
}

export async function synthesizeCommentaryWav({
  lines = [],
  apiKey = process.env.GEMINI_API_KEY,
  fetchImpl = fetch,
}) {
  if (!apiKey || !Array.isArray(lines) || lines.length === 0) return null;

  const uniqueSpeakers = [...new Set(lines.map((l) => l.speaker))];
  const isMulti = uniqueSpeakers.length > 1;

  const transcript = isMulti
    ? lines
        .map((l) => `${l.speaker === "A" ? "Analyst" : "Presenter"}: ${l.text}`)
        .join("\n")
    : lines.map((l) => l.text).join(" ");

  const speechConfig = isMulti
    ? {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            { speaker: "Analyst", voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_A } } },
            { speaker: "Presenter", voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_B } } },
          ],
        },
      }
    : {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: uniqueSpeakers[0] === "A" ? VOICE_A : VOICE_B,
          },
        },
      };

  const direction = isMulti
    ? `Perform this two-person live snooker broadcast dialogue naturally (Analyst is calm and authoritative; Presenter is energetic and enthusiastic):\n${transcript}`
    : `Speak as a professional live snooker broadcast commentator (${uniqueSpeakers[0] === "A" ? "calm authoritative analyst" : "energetic charismatic presenter"}): "${transcript}"`;

  const res = await fetchImpl(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: direction }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig,
        },
      }),
    }
  );
  if (!res.ok) return null;
  const data = await res.json();
  const inline = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) return null;

  const rawBuf = Buffer.from(inline.data, "base64");
  const mime = String(inline.mimeType || "").toLowerCase();
  if (mime.includes("wav")) return rawBuf;
  const rateMatch = mime.match(/rate=(\d+)/);
  const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
  return pcmL16ToWavBuffer(rawBuf, sampleRate);
}
