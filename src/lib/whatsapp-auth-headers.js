/**
 * Builds authenticated headers for staff/admin/game-session WhatsApp requests
 * without exposing tokens in request bodies or URLs.
 */
export function buildWhatsappAuthHeaders() {
  const headers = { "Content-Type": "application/json" };
  try {
    const bearer = sessionStorage.getItem("qclub_admin_access_token_v2") || "";
    if (bearer) headers.Authorization = "Bearer " + bearer;
    const gameToken =
      sessionStorage.getItem("qclub_qchase_game_token_access") ||
      sessionStorage.getItem("qclub_qchase_game_token_final_lock") ||
      "";
    if (gameToken) headers["x-qclub-game-token"] = gameToken;
  } catch {}
  return headers;
}
