import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const TABLE = "qclub_state";
const KEY = "main";

function getTestToken() {
  return String(process.env.QCLUB_PRINT_TEST_TOKEN || "").trim();
}

function tokensMatch(provided, expected) {
  const a = Buffer.from(String(provided || ""), "utf8");
  const b = Buffer.from(String(expected || ""), "utf8");
  if (!a.length || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function getSupabaseClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.QCLUB_SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Missing Supabase service role environment variables");
  }

  return createClient(url, key, {
    auth: { persistSession: false },
  });
}

async function readState(supabase) {
  const { data, error } = await supabase
    .from(TABLE)
    .select("state")
    .eq("key", KEY)
    .maybeSingle();

  if (error) throw new Error(error.message || "Supabase read failed");

  return data?.state || {};
}

async function writeState(supabase, state) {
  const { error } = await supabase
    .from(TABLE)
    .upsert(
      {
        key: KEY,
        state,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );

  if (error) throw new Error(error.message || "Supabase write failed");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({
      ok: false,
      error: "Method not allowed",
    });
  }

  try {
    const expectedToken = getTestToken();
    if (!expectedToken) {
      return res.status(503).json({
        ok: false,
        error: "Print test order endpoint is disabled",
      });
    }

    const token = String(req.headers["x-qclub-print-test-token"] || req.query?.token || req.body?.token || "").trim();

    if (!tokensMatch(token, expectedToken)) {
      return res.status(403).json({
        ok: false,
        error: "Invalid token",
      });
    }

    const supabase = getSupabaseClient();
    const state = await readState(supabase);

    const existingOrders = Array.isArray(state.foodOrders) ? state.foodOrders : [];

    const nowIso = new Date().toISOString();
    const orderId = "QC-TEST-" + Date.now().toString().slice(-6);

    const testOrder = {
      id: orderId,
      name: "Print Bridge Test",
      mobile: "9774219051",
      status: "Paid",
      total: 1,
      time: Date.now(),
      createdAt: nowIso,
      paidAt: nowIso,
      items: [
        {
          name: "Test",
          qty: 1,
          price: 1,
          lineTotal: 1,
        },
      ],
      printMeta: {
        status: "pending",
        source: "manual_test_order",
      },
    };

    const updatedOrders = [testOrder, ...existingOrders];

    await writeState(supabase, {
      ...state,
      foodOrders: updatedOrders,
    });

    return res.status(200).json({
      ok: true,
      order: testOrder,
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error?.message || "Server error",
    });
  }
}