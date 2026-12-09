const FLOW_KEY = "lj_booth_flow_v1";

export type BoothFlowSnapshot = {
  step: string;
  resultId: string | null;
  resultUrl: string | null;
  uploadId?: string | null;
  draftExpiresAt: string;
};

function canUseStorage(): boolean {
  return typeof window !== "undefined" && typeof sessionStorage !== "undefined";
}

export function readBoothFlowSnapshot(): BoothFlowSnapshot | null {
  if (!canUseStorage()) return null;
  try {
    const raw = sessionStorage.getItem(FLOW_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BoothFlowSnapshot;
    if (!parsed?.draftExpiresAt) return null;
    if (new Date(parsed.draftExpiresAt).getTime() < Date.now()) {
      sessionStorage.removeItem(FLOW_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeBoothFlowSnapshot(snapshot: BoothFlowSnapshot): void {
  if (!canUseStorage()) return;
  try {
    sessionStorage.setItem(FLOW_KEY, JSON.stringify(snapshot));
  } catch {
    /* quota / private mode */
  }
}

export function clearBoothFlowSnapshot(): void {
  if (!canUseStorage()) return;
  try {
    sessionStorage.removeItem(FLOW_KEY);
  } catch {
    /* ignore */
  }
}