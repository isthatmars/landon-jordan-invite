/**
 * Party live upload window (America/New_York).
 * Open: Sat Dec 20, 2026 00:00:00 ET → Mon Dec 22, 2026 23:59:59 ET.
 *
 * Overrides (for testing):
 * - LIVE_UPLOAD_FORCE_OPEN=1  → always open
 * - LIVE_UPLOAD_FORCE_CLOSED=1 → always closed
 * - LIVE_UPLOAD_WINDOW_OVERRIDE=open|closed → same (wins over FORCE_* if set)
 */

export const LIVE_TZ = "America/New_York";

/** Inclusive open instant (ET wall → UTC). Dec 2026 is EST (UTC-5). */
export const LIVE_WINDOW_OPEN_UTC = Date.UTC(2026, 11, 20, 5, 0, 0);
/** Inclusive close instant: Mon Dec 22, 2026 23:59:59.999 ET. */
export const LIVE_WINDOW_CLOSE_UTC = Date.UTC(2026, 11, 23, 4, 59, 59, 999);

export type LiveWindowState = {
  open: boolean;
  phase: "before" | "open" | "after";
  opensAtIso: string;
  closesAtIso: string;
  nowIso: string;
  override: "open" | "closed" | null;
  message: string;
};

function readOverride(): "open" | "closed" | null {
  const raw = (process.env.LIVE_UPLOAD_WINDOW_OVERRIDE || "").trim().toLowerCase();
  if (raw === "open" || raw === "closed") return raw;
  if (/^(1|true|yes|on)$/i.test(process.env.LIVE_UPLOAD_FORCE_OPEN || "")) return "open";
  if (/^(1|true|yes|on)$/i.test(process.env.LIVE_UPLOAD_FORCE_CLOSED || "")) return "closed";
  return null;
}

export function getLiveWindowState(now = new Date()): LiveWindowState {
  const override = readOverride();
  const opensAtIso = new Date(LIVE_WINDOW_OPEN_UTC).toISOString();
  const closesAtIso = new Date(LIVE_WINDOW_CLOSE_UTC).toISOString();
  const nowIso = now.toISOString();
  const ms = now.getTime();

  let phase: LiveWindowState["phase"];
  if (ms < LIVE_WINDOW_OPEN_UTC) phase = "before";
  else if (ms > LIVE_WINDOW_CLOSE_UTC) phase = "after";
  else phase = "open";

  let open = phase === "open";
  if (override === "open") open = true;
  if (override === "closed") open = false;

  let message: string;
  if (override === "open") {
    message = "Live uploads are open (test override).";
  } else if (override === "closed") {
    message = "Live uploads are closed (test override).";
  } else if (phase === "before") {
    message = "Opens Saturday at midnight (Eastern).";
  } else if (phase === "after") {
    message = "Uploads closed — thanks for sharing the weekend with us.";
  } else {
    message = "Share photos & videos from the party weekend.";
  }

  return { open, phase, opensAtIso, closesAtIso, nowIso, override, message };
}

export function assertLiveWindowOpen(now = new Date()): LiveWindowState | null {
  const state = getLiveWindowState(now);
  return state.open ? null : state;
}

/** Production short URL target for QR / print copy. */
export function liveUploadPublicUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.landonandjordan.com").trim();
  const base = raw.replace(/\/$/, "") || "https://www.landonandjordan.com";
  return `${base}/live`;
}
