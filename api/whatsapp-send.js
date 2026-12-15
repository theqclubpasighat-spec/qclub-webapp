import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const MSG91_WHATSAPP_URL =
  "https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/";
const MSG91_WHATSAPP_BULK_URL =
  "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/";
const QLOUNGE_SUCCESS_TEMPLATE = "qlounge_order_success_v2";
const QLOUNGE_TEMPLATE_NAMESPACE = "81882be1_5490_4998_98fb_29f89d47fdb4";

function env(name = "") {
  return String(process.env[name] || "").trim();
}

function getMode() {
  const raw = env("MSG91_WHATSAPP_MODE") || "dry_run";
  return raw.toLowerCase() === "live" ? "live" : "dry_run";
}

export function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function cleanText(value = "", maxLength = 1200) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function readProvider(body) {
  return cleanText(body?.provider || body?.meta?.provider || "msg91", 40).toLowerCase();
}

function readLabel(body) {
  return cleanText(
    body?.messageType ||
      body?.label ||
      body?.meta?.label ||
      body?.msg91Payload?.meta?.label ||
      "",
    120
  ).toLowerCase();
}

function readRequestedTemplateName(body) {
  return cleanText(
    body?.templateName ||
      body?.payload?.template?.name ||
      body?.msg91Payload?.payload?.template?.name ||
      "",
    120
  );
}

function readTemplateParams(body) {
  if (Array.isArray(body?.templateParams)) {
    return body.templateParams.map((x) => cleanText(x)).filter(Boolean);
  }

  const nested =
    body?.msg91Payload?.payload?.template?.components ||
    body?.payload?.template?.components ||
    [];

  if (!Array.isArray(nested)) return [];

  return nested
    .flatMap((component) => component?.parameters || [])
    .map((param) => cleanText(param?.text || param?.value || ""))
    .filter(Boolean);
}

const MSG91_TEMPLATE_PARAM_SPECS = {
  food_success: {
    params: ["customer_name", "food_order_no", "food_items", "amount", "service_note"],
  },
  food_failed: {
    params: ["customer_name", "food_order_no", "amount"],
  },
  qshop_order_success: {
  params: ["customer_name", "qshop_order_no", "qshop_items", "amount"],
},
  qshop_order_failed: {
    params: ["customer_name", "qshop_order_no", "amount"],
  },
  shop_success: {
  params: ["customer_name", "qshop_order_no", "qshop_items", "amount"],
},
  shop_failed: {
    params: ["customer_name", "qshop_order_no", "amount"],
  },
  booking_success: {
    params: ["customer_name", "booking_ref", "table_label", "booking_date", "booking_slot"],
  },
  booking_failed: {
    params: ["customer_name", "booking_ref", "table_label", "booking_date", "booking_slot"],
  },
  membership_success: {
    params: ["customer_name", "tier", "activated_at", "valid_until"],
  },
  membership_failed: {
    params: ["customer_name", "tier", "amount"],
  },
  tournament_success: {
    params: ["customer_name", "tournament_name", "tournament_fee"],
  },
  tournament_failed: {
    params: ["customer_name", "tournament_name", "tournament_fee"],
  },
  "q chase final result": {
  params: [
    "player_name",
    "game_no",
    "table_name",
    "date_time",
    "players_line",
    "multiplier",
    "raw_snooker_points",
    "handicap_adjustment",
    "adjusted_snooker_points",
    "q_points",
    "final_score",
    "rank",
    "winner_line",
    "ranking_line",
  ],
},

"kitty final result": {
  params: [
    "player_name",
    "game_no",
    "table_name",
    "game_type",
    "date",
    "start_time",
    "end_time",
    "duration",
    "winner",
    "kitty_entry",
    "ball_out_penalty",
    "kitty_add_on",
    "ball_out_pays",
    "not_out_pays",
    "your_result",
    "kitty_points_won_by_winner",
    "winner_net_kitty_points",
    "player_summary",
    "table_charge",
    "final_locked_at",
  ],
},
};

function normalizeTemplateParamsForLabel(label = "", templateParams = []) {
  const spec = MSG91_TEMPLATE_PARAM_SPECS[label] || null;
  if (!spec) return templateParams;

  const sourceIndexes =
    Array.isArray(spec.fromInputIndexes) && spec.fromInputIndexes.length
      ? spec.fromInputIndexes
      : spec.params.map((_, index) => index);

  if (label === "food_success" && templateParams.length === spec.params.length) {
    return templateParams.map((value) => cleanText(value || "—") || "—");
  }

  return sourceIndexes.map((index) => cleanText(templateParams[index] || "—") || "—");
}

function templateAllowlist() {
  return {
    membership_success: env("MSG91_MEMBERSHIP_SUCCESS_TEMPLATE"),
    membership_failed: env("MSG91_MEMBERSHIP_FAILED_TEMPLATE"),
    tournament_success: env("MSG91_TOURNAMENT_SUCCESS_TEMPLATE"),
    tournament_failed: env("MSG91_TOURNAMENT_FAILED_TEMPLATE"),
    food_success: env("MSG91_FOOD_SUCCESS_TEMPLATE") || QLOUNGE_SUCCESS_TEMPLATE,
    food_failed: env("MSG91_FOOD_FAILED_TEMPLATE"),
    booking_success: env("MSG91_BOOKING_SUCCESS_TEMPLATE"),
    booking_failed: env("MSG91_BOOKING_FAILED_TEMPLATE"),
    qshop_order_success: env("MSG91_QSHOP_SUCCESS_TEMPLATE"),
    qshop_order_failed: env("MSG91_QSHOP_FAILED_TEMPLATE"),
    shop_success: env("MSG91_QSHOP_SUCCESS_TEMPLATE"),
    shop_failed: env("MSG91_QSHOP_FAILED_TEMPLATE"),
    otp: env("MSG91_OTP_TEMPLATE"),
    guest_otp: env("MSG91_OTP_TEMPLATE"),
    otp_success: env("MSG91_OTP_TEMPLATE"),
    job_application_received:
      env("MSG91_JOB_APPLICATION_RECEIVED_TEMPLATE") || "job_application_received",
    job_interview_call:
  env("MSG91_JOB_INTERVIEW_CALL_TEMPLATE") || "job_interview_call",

"q chase final result":
  env("MSG91_QCHASE_RESULT_HANDICAP_TEMPLATE") || "qchase_result_handicap_v2",
  "kitty final result":
  env("MSG91_KITTY_RESULT_TEMPLATE") || "kitty_result_settlement",
  };
}

function findParamSpecLabelForTemplateName(templateName = "") {
  const cleanTemplateName = cleanText(templateName, 120);
  if (!cleanTemplateName) return "";
  if (MSG91_TEMPLATE_PARAM_SPECS[cleanTemplateName]) return cleanTemplateName;

  const allowlist = templateAllowlist();
  const found = Object.entries(allowlist).find(([, allowedTemplate]) => {
    return allowedTemplate && allowedTemplate === cleanTemplateName;
  });

  return MSG91_TEMPLATE_PARAM_SPECS[found?.[0]] ? found[0] : "";
}

function resolveTemplateName(body) {
  const label = readLabel(body);
  const requestedTemplateName = readRequestedTemplateName(body);
  const allowlist = templateAllowlist();
  const mapped = allowlist[label] || "";
  const approvedTemplates = new Set(Object.values(allowlist).filter(Boolean));

  if (mapped) {
    return {
      label,
      templateName: mapped,
      requestedTemplateName,
      allowed: true,
      source: "message_type_mapping",
    };
  }

  if (requestedTemplateName && approvedTemplates.has(requestedTemplateName)) {
    return {
      label,
      templateName: requestedTemplateName,
      requestedTemplateName,
      allowed: true,
      source: "approved_template_name",
    };
  }

  return {
    label,
    templateName: "",
    requestedTemplateName,
    allowed: false,
    source: "",
  };
}

function buildMsg91RequestBody({ phone, templateName, templateParams }) {
  if (templateName === QLOUNGE_SUCCESS_TEMPLATE) {
    return {
      integrated_number: env("MSG91_SENDER_NUMBER"),
      content_type: "template",
      payload: {
        messaging_product: "whatsapp",
        type: "template",
        template: {
          name: QLOUNGE_SUCCESS_TEMPLATE,
          language: {
            code: "en",
            policy: "deterministic",
          },
          namespace: QLOUNGE_TEMPLATE_NAMESPACE,
          to_and_components: [
            {
              to: [phone],
              components: Object.fromEntries(
                templateParams.map((value, index) => [
                  `body_${index + 1}`,
                  { type: "text", value: cleanText(value) },
                ])
              ),
            },
          ],
        },
      },
    };
  }

  return {
    integrated_number: env("MSG91_SENDER_NUMBER"),
    content_type: "template",
    payload: {
      to: phone,
      messaging_product: "whatsapp",
      type: "template",
      template: {
        name: templateName,
        language: {
          code: "en",
          policy: "deterministic",
        },
        components: templateParams.length
          ? [
              {
                type: "body",
                parameters: templateParams.map((value) => ({
                  type: "text",
                  text: cleanText(value),
                })),
              },
            ]
          : [],
      },
    },
  };
}

export function verifyWhatsappCallerGameToken(token = "") {
  const secret = env("QCLUB_PAYMENT_LINK_SECRET") || env("CASHFREE_SECRET_KEY");
  const parts = String(token || "").trim().slice(0, 1200).split(".");
  if (!secret || parts.length !== 3) return false;
  const [scope, expText, signature] = parts;
  if (!["access", "final_lock"].includes(scope)) return false;
  const expiresAt = Number(expText);
  if (!Number.isFinite(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false;
  const expected = createHmac("sha256", secret)
    .update("qchase-game-token|" + scope + "." + expText)
    .digest("base64url");
  const aa = Buffer.from(String(signature));
  const bb = Buffer.from(String(expected));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

async function authorizeWhatsappCaller(req) {
  const gameToken = String(req.headers?.["x-qclub-game-token"] || "").trim();
  if (gameToken && verifyWhatsappCallerGameToken(gameToken)) {
    return { ok: true, kind: "game_token" };
  }

  const rawAuth = String(req.headers?.authorization || req.headers?.Authorization || "").trim();
  const bearerToken = rawAuth.toLowerCase().startsWith("bearer ") ? rawAuth.slice(7).trim() : "";
  if (!bearerToken) return { ok: false };

  const url = env("SUPABASE_URL") || env("VITE_SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY") || env("QCLUB_SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return { ok: false };

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const tokenHash = createHash("sha256").update(bearerToken).digest("hex");
  const { data, error } = await supabase
    .from("snooker_auth_sessions")
    .select("role,staff_id")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (error || !data || !["ADMIN", "STAFF"].includes(data.role)) {
    return { ok: false };
  }
  return { ok: true, kind: "staff_session", role: data.role, staffId: data.staff_id };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({
      ok: false,
      error: "Method not allowed",
    });
  }

  const callerAuth = await authorizeWhatsappCaller(req);
  if (!callerAuth.ok) {
    return res.status(401).json({
      ok: false,
      error: "AUTH_REQUIRED",
    });
  }

  try {
    const body = req.body || {};
    const mode = getMode();
    const phone = normalizePhone(body?.phone || body?.recipient?.phone || "");
    const provider = readProvider(body);
    const templateResolution = resolveTemplateName(body);
    const rawTemplateParams = readTemplateParams(body);
    const paramSpecLabel =
      templateResolution.label || findParamSpecLabelForTemplateName(templateResolution.templateName);
    const templateParams = normalizeTemplateParamsForLabel(paramSpecLabel, rawTemplateParams);
    const authKey = env("MSG91_AUTH_KEY");
    const senderNumber = env("MSG91_SENDER_NUMBER");

    const errors = [];

    if (provider !== "msg91") errors.push("Unsupported provider");
    if (!phone) errors.push("Missing phone");
    if (!senderNumber) errors.push("MSG91_SENDER_NUMBER is missing on server");
    if (!templateResolution.allowed) errors.push("Template is not approved for this message type");
    if (!templateResolution.templateName) errors.push("Missing approved template name");

    if (errors.length) {
      return res.status(400).json({
        ok: false,
        dryRun: mode !== "live",
        error: "Validation failed",
        errors,
        validated: {
          phone,
          provider,
          label: templateResolution.label,
          requestedTemplateName: templateResolution.requestedTemplateName,
          templateName: templateResolution.templateName,
          templateSource: templateResolution.source,
          templateParamsCount: templateParams.length,
          templateParamOrder: MSG91_TEMPLATE_PARAM_SPECS[paramSpecLabel]?.params || null,
          rawTemplateParamsCount: rawTemplateParams.length,
          mode,
        },
      });
    }

    const msg91RequestBody = buildMsg91RequestBody({
      phone,
      templateName: templateResolution.templateName,
      templateParams,
    });

    if (mode !== "live") {
      return res.status(200).json({
        ok: true,
        dryRun: true,
        message: "MSG91 dry-run accepted. No live send attempted.",
        validated: {
          phone,
          provider,
          label: templateResolution.label,
          templateName: templateResolution.templateName,
          templateSource: templateResolution.source,
          templateParamsCount: templateParams.length,
          templateParamOrder: MSG91_TEMPLATE_PARAM_SPECS[paramSpecLabel]?.params || null,
          rawTemplateParamsCount: rawTemplateParams.length,
          mode,
        },
      });
    }

    if (!authKey) {
      return res.status(500).json({
        ok: false,
        dryRun: false,
        error: "MSG91_AUTH_KEY is missing on server",
      });
    }

    const targetUrl = templateResolution.templateName === QLOUNGE_SUCCESS_TEMPLATE ? MSG91_WHATSAPP_BULK_URL : MSG91_WHATSAPP_URL;
    let upstream = null;
    let rawText = "";
    let lastNetErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        upstream = await fetch(targetUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            authkey: authKey,
          },
          body: JSON.stringify(msg91RequestBody),
        });
        rawText = await upstream.text();
        if (upstream.ok || upstream.status < 500) break;
      } catch (err) {
        lastNetErr = err;
      }
      if (attempt === 0) await new Promise((r) => setTimeout(r, 350));
    }

    if (!upstream) {
      throw lastNetErr || new Error("MSG91 upstream request failed");
    }

    let upstreamJson = null;
    try {
      upstreamJson = rawText ? JSON.parse(rawText) : null;
    } catch {
      upstreamJson = null;
    }

    try {
      const sbUrl = env("SUPABASE_URL") || env("VITE_SUPABASE_URL");
      const sbKey = env("SUPABASE_SERVICE_ROLE_KEY") || env("QCLUB_SUPABASE_SERVICE_ROLE_KEY");
      if (sbUrl && sbKey) {
        const sb = createClient(sbUrl, sbKey, { auth: { persistSession: false } });
        await sb.from("snooker_notification_requests").insert({
          phone,
          channel: "WHATSAPP",
          status: upstream.ok ? "SENT" : "FAILED",
          provider: "MSG91",
          provider_response: upstreamJson || { raw: cleanText(rawText, 1000) },
          error: upstream.ok ? null : cleanText(rawText, 1000),
          requested_by: cleanText(callerAuth.staffId || callerAuth.kind || "system", 120),
          sent_at: upstream.ok ? new Date().toISOString() : null,
        });
      }
    } catch {
      // Non-fatal: delivery audit logging must never break WhatsApp response
    }

    return res.status(upstream.status).json({
      ok: upstream.ok,
      dryRun: false,
      message: upstream.ok ? "MSG91 live request sent." : "MSG91 live request failed.",
      validated: {
        phone,
        provider,
        label: templateResolution.label,
        templateName: templateResolution.templateName,
        templateSource: templateResolution.source,
        templateParamsCount: templateParams.length,
        templateParamOrder: MSG91_TEMPLATE_PARAM_SPECS[paramSpecLabel]?.params || null,
        rawTemplateParamsCount: rawTemplateParams.length,
        mode,
      },
      upstreamStatus: upstream.status,
      upstreamResponse: upstreamJson || rawText,
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: "Server error",
      details: String(error?.message || error),
    });
  }
}
