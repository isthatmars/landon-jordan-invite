import { GROUP_SMS_BATCH_SIZE } from "@/lib/sms-deep-link";

const STORAGE_PREFIX = "landon-jordan-admin-sms-batches:v1:";

export type StableSmsBatchStore = {
  batches: string[][];
};

export function stableSmsBatchesStorageKey(
  segment: string,
  selectedIds?: string[],
): string {
  if (segment === "selected") {
    const ids = [...(selectedIds ?? [])].sort().join("|");
    return `${STORAGE_PREFIX}selected:${ids}`;
  }
  return `${STORAGE_PREFIX}${segment}`;
}

function loadStore(key: string): StableSmsBatchStore | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StableSmsBatchStore;
    if (!parsed?.batches || !Array.isArray(parsed.batches)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveStore(key: string, store: StableSmsBatchStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(store));
  } catch {
    // ignore quota / private mode
  }
}

function phoneToBatchIndex(batches: string[][]): Map<string, number> {
  const map = new Map<string, number>();
  batches.forEach((batch, i) => {
    for (const phone of batch) {
      if (!map.has(phone)) map.set(phone, i);
    }
  });
  return map;
}

function chunkPhonesInOrder(phones: string[], batchSize: number): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < phones.length; i += batchSize) {
    out.push(phones.slice(i, i + batchSize));
  }
  return out;
}

/**
 * Append-only batch assignment for admin group SMS. Each phone keeps the batch it was
 * first placed in; new numbers fill the last incomplete batch or start a new one.
 * Persisted in localStorage on this browser (per audience segment).
 */
export function syncStableSmsBatches(opts: {
  phones: string[];
  segment: string;
  selectedIds?: string[];
  batchSize?: number;
}): string[][] {
  const batchSize = Math.max(1, opts.batchSize ?? GROUP_SMS_BATCH_SIZE);
  const key = stableSmsBatchesStorageKey(opts.segment, opts.selectedIds);
  const currentSet = new Set(opts.phones);

  if (opts.phones.length === 0) return [];

  const loaded = loadStore(key);
  let batches: string[][] =
    loaded?.batches?.map((batch) => batch.filter(Boolean)) ?? [];

  if (batches.length === 0) {
    batches = chunkPhonesInOrder(opts.phones, batchSize);
    saveStore(key, { batches });
    return batches;
  }

  const assigned = phoneToBatchIndex(batches);

  for (const phone of opts.phones) {
    if (assigned.has(phone)) continue;

    let placed = false;
    for (let i = batches.length - 1; i >= 0; i--) {
      const batch = batches[i]!;
      if (batch.length < batchSize) {
        batch.push(phone);
        assigned.set(phone, i);
        placed = true;
        break;
      }
    }
    if (!placed) {
      batches.push([phone]);
      assigned.set(phone, batches.length - 1);
    }
  }

  saveStore(key, { batches });

  return batches
    .map((batch) => batch.filter((p) => currentSet.has(p)))
    .filter((batch) => batch.length > 0);
}

/** SSR / non-persisted fallback: fixed-size chunks in list order. */
export function chunkSmsPhonesForDisplay(
  phones: string[],
  batchSize: number = GROUP_SMS_BATCH_SIZE,
): string[][] {
  return chunkPhonesInOrder(phones, batchSize);
}