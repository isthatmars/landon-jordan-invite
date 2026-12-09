import { isRsvpComing } from "@/lib/rsvp-csv";
import type { MessageLog, RsvpRecord, SiteContent } from "@/lib/types";

/** iOS/Messages may refuse or stall when too many addresses are in one `sms://` link. */
export const IOS_GROUP_SMS_SOFT_LIMIT = 25;

/** Auto-split group threads around this size — keeps `sms://` URLs under iOS limits. */
export const GROUP_SMS_BATCH_SIZE = 10;

/** Safari / Messages may ignore links longer than ~2k characters. */
export const SMS_DEEP_LINK_MAX_LENGTH = 2000;

export type SmsAudienceSegment = "selected" | "attending" | "all" | "incomplete";

/** Group MMS thread vs private one-recipient composer per send. */
export type SmsSendMode = "group" | "one-by-one";

export type SmsClientPlatform = "ios" | "android" | "unknown";

function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

/** Normalize to E.164-ish `+1…` for US 10-digit numbers; keeps other lengths as `+digits`. */
export function normalizePhoneForSms(phone: string): string | null {
  const d = phoneDigits(phone);
  if (d.length < 7) return null;
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return `+${d}`;
}

/** Digits-only form for Android `sms:` multi-recipient URIs (no `+`, US numbers → 10 digits). */
export function phoneDigitsForSmsUri(e164: string): string {
  const d = phoneDigits(e164);
  if (d.length === 11 && d.startsWith("1")) return d.slice(1);
  return d;
}

function encodeSmsAddressList(phones: string[], platform: SmsClientPlatform): string {
  if (platform === "android") {
    return phones.map(phoneDigitsForSmsUri).join(",");
  }
  return phones.map((p) => encodeURIComponent(p)).join(",");
}

export function pickSegmentRsvps(
  rsvps: RsvpRecord[],
  segment: SmsAudienceSegment | MessageLog["segment"],
  ids?: string[],
): RsvpRecord[] {
  if (segment === "one" || segment === "selected") {
    const set = new Set(ids || []);
    return rsvps.filter((r) => set.has(r.id));
  }
  if (segment === "attending") {
    return rsvps.filter((r) => isRsvpComing(r));
  }
  if (segment === "incomplete") {
    return rsvps.filter((r) => r.abandoned || r.status === "incomplete");
  }
  return rsvps;
}

export function pickPhoneRecipients(
  rsvps: RsvpRecord[],
  segment: SmsAudienceSegment | MessageLog["segment"],
  ids?: string[],
): RsvpRecord[] {
  if (segment === "one" || segment === "selected") {
    const set = new Set(ids || []);
    return rsvps.filter((r) => set.has(r.id) && normalizePhoneForSms(r.phone));
  }
  if (segment === "attending") {
    return rsvps.filter(
      (r) => isRsvpComing(r) && Boolean(normalizePhoneForSms(r.phone)),
    );
  }
  if (segment === "incomplete") {
    return rsvps.filter(
      (r) =>
        (r.abandoned || r.status === "incomplete") &&
        Boolean(normalizePhoneForSms(r.phone)),
    );
  }
  return rsvps.filter((r) => Boolean(normalizePhoneForSms(r.phone)));
}

export function uniqueSmsPhones(rsvps: RsvpRecord[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rsvps) {
    const n = normalizePhoneForSms(r.phone);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

export function detectSmsClientPlatform(): SmsClientPlatform {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  // macOS Messages understands the iOS multi-recipient scheme.
  if (/Macintosh|Mac OS X/i.test(ua)) return "ios";
  return "unknown";
}

/**
 * Build a device-specific `sms:` URL that opens the native composer (no server send).
 *
 * iOS / macOS multi-recipient: `sms://open?addresses=a,b;?&body=…` (undocumented but widely used).
 * Android multi-recipient: `sms:num1,num2;?&body=…`
 */
export function dedupeNormalizedPhones(phones: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of phones) {
    const n = normalizePhoneForSms(raw);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

export function buildGroupSmsUrl(opts: {
  phones: string[];
  body?: string;
  platform?: SmsClientPlatform;
}): string | null {
  const phones = dedupeNormalizedPhones(opts.phones);
  if (phones.length === 0) return null;

  const trimmedBody = opts.body?.trim();
  const encodedBody = trimmedBody ? encodeURIComponent(trimmedBody) : "";
  const platform = opts.platform ?? detectSmsClientPlatform();
  const addresses = encodeSmsAddressList(phones, platform);

  if (platform === "android") {
    if (encodedBody) return `sms:${addresses}?body=${encodedBody}`;
    return `sms:${addresses}`;
  }

  if (encodedBody) return `sms://open?addresses=${addresses};?&body=${encodedBody}`;
  return `sms://open?addresses=${addresses}`;
}

/** Single-recipient composer — used for one-by-one texting on iOS. */
export function buildSingleSmsUrl(opts: {
  phone: string;
  body?: string;
  platform?: SmsClientPlatform;
}): string | null {
  const phones = dedupeNormalizedPhones([opts.phone]);
  if (phones.length === 0) return null;
  const e164 = phones[0]!;
  const trimmedBody = opts.body?.trim();
  const encodedBody = trimmedBody ? encodeURIComponent(trimmedBody) : "";
  const platform = opts.platform ?? detectSmsClientPlatform();
  const address = platform === "android" ? phoneDigitsForSmsUri(e164) : e164;

  if (platform === "android") {
    if (encodedBody) return `sms:${address}?body=${encodedBody}`;
    return `sms:${address}`;
  }

  const encodedAddress = encodeURIComponent(address);
  if (encodedBody) return `sms:${encodedAddress}?body=${encodedBody}`;
  return `sms:${encodedAddress}`;
}

export function formatPhonesForClipboard(phones: string[]): string {
  return phones.join("\n");
}

/** Comma-separated E.164 list — paste into Messages “To” on Mac or iPhone. */
export function formatPhonesCommaSeparated(phones: string[]): string {
  return phones.join(",");
}

export type GroupSmsBatch = { phones: string[]; url: string };

/** Count recipients encoded in a group or single `sms:` deep link (for admin confirmation). */
export function countAddressesInSmsUrl(url: string): number {
  const trimmed = url.trim();
  if (!trimmed) return 0;

  const openIdx = trimmed.indexOf("open?addresses=");
  if (openIdx !== -1) {
    const rest = trimmed.slice(openIdx + "open?addresses=".length);
    const addresses = rest.split(";")[0] ?? "";
    if (!addresses) return 0;
    return addresses.split(",").filter(Boolean).length;
  }

  if (trimmed.startsWith("sms:")) {
    const path = trimmed.slice(4).split("?")[0] ?? "";
    if (path.includes(",")) return path.split(",").filter(Boolean).length;
    return path ? 1 : 0;
  }

  return 0;
}

/** True when every batch is a single guest — usually a too-long message or wrong send mode. */
export function groupSmsBatchesAreOnePerPerson(batches: GroupSmsBatch[]): boolean {
  return batches.length > 1 && batches.every((b) => b.phones.length === 1);
}

/**
 * Split recipients into one or more group `sms:` links that stay under length limits.
 * Shrinks batch size until each URL fits, then advances by that batch.
 */
export function buildGroupSmsBatches(opts: {
  phones: string[];
  body?: string;
  platform?: SmsClientPlatform;
  maxBatchSize?: number;
  maxUrlLength?: number;
}): GroupSmsBatch[] {
  const all = dedupeNormalizedPhones(opts.phones);
  if (all.length === 0) return [];

  const maxBatch = Math.max(1, opts.maxBatchSize ?? GROUP_SMS_BATCH_SIZE);
  const maxLen = opts.maxUrlLength ?? SMS_DEEP_LINK_MAX_LENGTH;
  const batches: GroupSmsBatch[] = [];
  let index = 0;

  while (index < all.length) {
    let size = Math.min(maxBatch, all.length - index);
    while (size >= 1) {
      const chunk = all.slice(index, index + size);
      const url = buildGroupSmsUrl({
        phones: chunk,
        body: opts.body,
        platform: opts.platform,
      });
      if (url && url.length <= maxLen) {
        batches.push({ phones: chunk, url });
        index += size;
        break;
      }
      size -= 1;
    }
    if (size < 1) {
      const lone = all[index]!;
      const url = buildSingleSmsUrl({
        phone: lone,
        body: opts.body,
        platform: opts.platform,
      });
      if (!url) break;
      batches.push({ phones: [lone], url });
      index += 1;
    }
  }

  return batches;
}

/**
 * Build group SMS links from pre-assigned phone groups (stable batches).
 * Each group may shrink further if a URL would exceed length limits.
 */
export function buildGroupSmsBatchesFromPhoneGroups(opts: {
  phoneGroups: string[][];
  body?: string;
  platform?: SmsClientPlatform;
  maxBatchSize?: number;
  maxUrlLength?: number;
}): GroupSmsBatch[] {
  const batches: GroupSmsBatch[] = [];
  for (const group of opts.phoneGroups) {
    if (group.length === 0) continue;
    const sub = buildGroupSmsBatches({
      phones: group,
      body: opts.body,
      platform: opts.platform,
      maxBatchSize: opts.maxBatchSize,
      maxUrlLength: opts.maxUrlLength,
    });
    batches.push(...sub);
  }
  return batches;
}

export function canOpenSmsInBrowser(platform: SmsClientPlatform): boolean {
  return platform === "ios" || platform === "android";
}

export function defaultPartySmsBody(content: SiteContent | null): string {
  const date = content?.eventDate?.trim() || "soon";
  const venue = content?.eventVenue?.trim();
  const where = venue ? ` at ${venue}` : "";
  const url = "https://www.landonandjordan.com";
  return `Hey! Quick note from Landon & Jordan's crew — ${date}${where}. Details & RSVP: ${url}`;
}
