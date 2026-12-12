function json(res, status, body) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(body);
}

/**
 * Legacy unauthenticated full-state writer retired as part of P0 security remediation.
 * All website state reads/writes must go through /api/snooker/v1/website/state.
 */
export function createStateWriteHandler() {
  return async function handler(_req, res) {
    return json(res, 410, {
      ok: false,
      error: "Legacy unauthenticated state writer retired. Refresh the app to use /api/snooker/v1/website/state.",
    });
  };
}

export default createStateWriteHandler();
