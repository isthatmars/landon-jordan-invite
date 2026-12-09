"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildGroupSmsBatchesFromPhoneGroups,
  buildSingleSmsUrl,
  canOpenSmsInBrowser,
  countAddressesInSmsUrl,
  defaultPartySmsBody,
  detectSmsClientPlatform,
  formatPhonesCommaSeparated,
  formatPhonesForClipboard,
  GROUP_SMS_BATCH_SIZE,
  groupSmsBatchesAreOnePerPerson,
  normalizePhoneForSms,
  pickPhoneRecipients,
  pickSegmentRsvps,
  type SmsAudienceSegment,
  type SmsSendMode,
  uniqueSmsPhones,
} from "@/lib/sms-deep-link";
import {
  chunkSmsPhonesForDisplay,
  syncStableSmsBatches,
} from "@/lib/sms-stable-batches";
import type { RsvpRecord, SiteContent } from "@/lib/types";

type Flash = (msg: string, tone?: "ok" | "warn") => void;

export function SmsFromPhonePanel({
  rsvps,
  selectedIds,
  content,
  onFlash,
}: {
  rsvps: RsvpRecord[];
  selectedIds: string[];
  content: SiteContent | null;
  onFlash: Flash;
}) {
  const [segment, setSegment] = useState<SmsAudienceSegment>("attending");
  const [body, setBody] = useState(() => defaultPartySmsBody(content));
  const [forceIosLink, setForceIosLink] = useState(false);
  const detected = useMemo(() => detectSmsClientPlatform(), []);
  const canLaunchMessages = canOpenSmsInBrowser(detected);
  const [sendMode, setSendMode] = useState<SmsSendMode>("one-by-one");
  const [oneByOneIndex, setOneByOneIndex] = useState(0);
  const [oneByOneStarted, setOneByOneStarted] = useState(false);
  const [oneByOneFinished, setOneByOneFinished] = useState(false);
  const [groupBatchIndex, setGroupBatchIndex] = useState(0);
  const [groupBatchStarted, setGroupBatchStarted] = useState(false);
  const [groupBatchFinished, setGroupBatchFinished] = useState(false);
  const awaitingMessagesReturn = useRef(false);
  const lastReturnHandledAt = useRef(0);

  const platform =
    forceIosLink || detected !== "android"
      ? "ios"
      : "android";

  const recipients = useMemo(
    () =>
      pickPhoneRecipients(
        rsvps,
        segment,
        segment === "selected" ? selectedIds : undefined,
      ),
    [rsvps, segment, selectedIds],
  );

  const phones = useMemo(() => uniqueSmsPhones(recipients), [recipients]);

  const segmentRsvps = useMemo(
    () =>
      pickSegmentRsvps(
        rsvps,
        segment,
        segment === "selected" ? selectedIds : undefined,
      ),
    [rsvps, segment, selectedIds],
  );

  const missingPhoneCount = segmentRsvps.length - recipients.length;

  const phoneLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of recipients) {
      const n = normalizePhoneForSms(r.phone);
      if (!n || map.has(n)) continue;
      const name = r.fullName?.trim() || [r.firstName, r.lastName].filter(Boolean).join(" ").trim();
      map.set(n, name || r.phone);
    }
    return map;
  }, [recipients]);

  const labelForPhone = useCallback(
    (phone: string) => phoneLabels.get(phone) ?? phone,
    [phoneLabels],
  );

  const [stablePhoneGroups, setStablePhoneGroups] = useState<string[][]>(() =>
    chunkSmsPhonesForDisplay(phones, GROUP_SMS_BATCH_SIZE),
  );

  useEffect(() => {
    setStablePhoneGroups(
      syncStableSmsBatches({
        phones,
        segment,
        selectedIds: segment === "selected" ? selectedIds : undefined,
        batchSize: GROUP_SMS_BATCH_SIZE,
      }),
    );
  }, [phones, segment, selectedIds]);

  const groupBatches = useMemo(
    () =>
      buildGroupSmsBatchesFromPhoneGroups({
        phoneGroups: stablePhoneGroups,
        body,
        platform,
      }),
    [stablePhoneGroups, body, platform],
  );
  const groupNeedsBatches = groupBatches.length > 1;
  const groupBatchesCollapsedToOne =
    sendMode === "group" && groupSmsBatchesAreOnePerPerson(groupBatches);
  const activeGroupBatch = groupBatches[groupBatchIndex] ?? groupBatches[0] ?? null;
  const activeGroupBatchAddressCount = activeGroupBatch
    ? countAddressesInSmsUrl(activeGroupBatch.url)
    : 0;

  const currentPhone = phones[oneByOneIndex] ?? null;
  const singleSmsUrl = useMemo(
    () =>
      currentPhone
        ? buildSingleSmsUrl({ phone: currentPhone, body, platform })
        : null,
    [currentPhone, body, platform],
  );

  useEffect(() => {
    setOneByOneIndex(0);
    setOneByOneStarted(false);
    setOneByOneFinished(false);
    setGroupBatchIndex(0);
    setGroupBatchStarted(false);
    setGroupBatchFinished(false);
    awaitingMessagesReturn.current = false;
  }, [phones, segment, sendMode]);

  const copy = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onFlash(okMsg);
    } catch {
      onFlash("Couldn’t copy — select and copy manually", "warn");
    }
  };

  const openSmsUrl = useCallback(
    (url: string) => {
      if (!canLaunchMessages) {
        onFlash(
          "Copy an SMS link below and open it on Kathy’s iPhone, or open Admin on her phone.",
          "warn",
        );
        return;
      }
      awaitingMessagesReturn.current = true;
      window.location.href = url;
    },
    [canLaunchMessages, onFlash],
  );

  const openGroupBatchAt = useCallback(
    (index: number) => {
      const batch = groupBatches[index];
      if (!batch?.url) {
        onFlash("No phone numbers in this batch", "warn");
        awaitingMessagesReturn.current = false;
        return;
      }
      setGroupBatchIndex(index);
      setGroupBatchStarted(true);
      openSmsUrl(batch.url);
    },
    [groupBatches, openSmsUrl, onFlash],
  );

  const advanceGroupBatch = useCallback(
    (openMessages: boolean) => {
      const next = groupBatchIndex + 1;
      if (next >= groupBatches.length) {
        awaitingMessagesReturn.current = false;
        setGroupBatchFinished(true);
        onFlash("All batches sent — you’re done!", "ok");
        return;
      }
      if (openMessages) openGroupBatchAt(next);
      else setGroupBatchIndex(next);
    },
    [groupBatchIndex, groupBatches.length, openGroupBatchAt, onFlash],
  );

  const openOneByOneAt = useCallback(
    (index: number) => {
      const phone = phones[index];
      if (!phone) {
        onFlash("No more numbers in this list", "warn");
        awaitingMessagesReturn.current = false;
        return;
      }
      const url = buildSingleSmsUrl({ phone, body, platform });
      if (!url) {
        onFlash("Invalid number", "warn");
        return;
      }
      setOneByOneIndex(index);
      setOneByOneStarted(true);
      openSmsUrl(url);
    },
    [phones, body, platform, openSmsUrl, onFlash],
  );

  const advanceOneByOne = useCallback(
    (openMessages: boolean) => {
      const next = oneByOneIndex + 1;
      if (next >= phones.length) {
        awaitingMessagesReturn.current = false;
        setOneByOneFinished(true);
        onFlash("All guests texted — you’re done!", "ok");
        return;
      }
      if (openMessages) openOneByOneAt(next);
      else setOneByOneIndex(next);
    },
    [oneByOneIndex, phones.length, openOneByOneAt, onFlash],
  );

  const skipOneByOne = useCallback(() => {
    const next = oneByOneIndex + 1;
    awaitingMessagesReturn.current = false;
    if (next >= phones.length) {
      setOneByOneIndex(Math.max(0, phones.length - 1));
      onFlash("Skipped to the end of the list", "ok");
      return;
    }
    setOneByOneIndex(next);
    onFlash(`Skipped to ${next + 1} of ${phones.length}`, "ok");
  }, [oneByOneIndex, phones.length, onFlash]);

  useEffect(() => {
    if (sendMode !== "one-by-one" || !canLaunchMessages) return;

    const onReturnToPage = () => {
      if (document.visibilityState === "hidden") return;
      if (!awaitingMessagesReturn.current) return;
      const now = Date.now();
      if (now - lastReturnHandledAt.current < 900) return;
      lastReturnHandledAt.current = now;
      awaitingMessagesReturn.current = false;
      advanceOneByOne(true);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") onReturnToPage();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onReturnToPage);
    window.addEventListener("focus", onReturnToPage);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onReturnToPage);
      window.removeEventListener("focus", onReturnToPage);
    };
  }, [sendMode, advanceOneByOne, canLaunchMessages]);

  const atLastGuest = phones.length > 0 && oneByOneIndex >= phones.length - 1;
  const atLastBatch =
    groupBatches.length > 0 && groupBatchIndex >= groupBatches.length - 1;

  const previewLines = useMemo(() => {
    const max = 6;
    return phones.slice(0, max).map((phone) => ({
      phone,
      label: labelForPhone(phone),
    }));
  }, [phones, labelForPhone]);

  const messageFieldLabel =
    sendMode === "one-by-one"
      ? "Message for every guest (edit here first — same text in each chat)"
      : "Message (optional — edit before sending in Messages)";

  return (
    <section className="admin-panel border border-neon-teal/35 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-bold tracking-wide">Text from this phone</h2>
        <p className="mt-1 text-sm text-violet-200 leading-relaxed">
          Mass email goes through the site; texts don’t. Admin can open{" "}
          <strong className="text-white font-semibold">Messages</strong> with guests and your text
          filled in — nothing sends until Kathy taps Send there.
        </p>
        <p className="mt-2 text-sm text-neon-gold leading-relaxed">
          <strong className="text-white font-semibold">If Send fails or spins forever:</strong> that’s
          usually a <strong className="text-white font-semibold">big group MMS</strong> (too many
          people in one thread), a bad number mixed in, or a carrier limit — not a broken link.
          Messages often opens fine and still can’t deliver. Use{" "}
          <strong className="text-white font-semibold">One at a time</strong> below (most reliable), or
          <strong className="text-white font-semibold"> Group batches</strong> (~
          {GROUP_SMS_BATCH_SIZE} per Messages).
        </p>
        {!canLaunchMessages && (
          <p className="mt-2 text-xs text-violet-300 leading-relaxed">
            You’re on a computer — copy an SMS link or open Admin on Kathy’s phone to launch
            Messages.
          </p>
        )}
        {detected === "android" && (
          <p className="mt-2 text-xs text-violet-400 leading-relaxed">
            Android group links often only fill one recipient; one-by-one is the default here.
          </p>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className="label-muted">How should Messages open?</legend>
        <label className="flex items-start gap-2 text-sm text-violet-200 cursor-pointer">
          <input
            type="radio"
            name="sms-send-mode"
            className="mt-1"
            checked={sendMode === "one-by-one"}
            onChange={() => setSendMode("one-by-one")}
          />
          <span>
            <strong className="text-white font-semibold">One at a time</strong> —{" "}
            <strong className="text-neon-gold font-semibold">1 person</strong> per Messages compose.
            Auto-advance opens the next guest after you return here. Best when group Send fails.
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-violet-200 cursor-pointer">
          <input
            type="radio"
            name="sms-send-mode"
            className="mt-1"
            checked={sendMode === "group"}
            onChange={() => setSendMode("group")}
          />
          <span>
            <strong className="text-white font-semibold">Group batches</strong> —{" "}
            <strong className="text-neon-teal font-semibold">up to {GROUP_SMS_BATCH_SIZE} people</strong>{" "}
            in one Messages thread per batch. Batches stay the same on this phone; new RSVPs join
            new batches. Tap <strong className="text-white font-semibold">Next batch</strong> or another
            Open batch button when you’re ready.
          </span>
        </label>
      </fieldset>

      {sendMode === "one-by-one" && phones.length > 1 && (
        <p className="text-xs text-neon-gold leading-relaxed border border-neon-gold/30 rounded px-3 py-2">
          You’re on <strong className="text-white">One at a time</strong> — each open adds{" "}
          <strong className="text-white">one</strong> guest to Messages. For about{" "}
          {GROUP_SMS_BATCH_SIZE} guests per compose, switch to{" "}
          <strong className="text-white">Group batches</strong> above.
        </p>
      )}

      <label className="block">
        <span className="label-muted">{messageFieldLabel}</span>
        <textarea
          className="input-dark min-h-[100px]"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>

      <label className="block">
        <span className="label-muted">Who should be on the text?</span>
        <select
          className="input-dark"
          value={segment}
          onChange={(e) => setSegment(e.target.value as SmsAudienceSegment)}
        >
          <option value="selected">
            Only RSVPs I checked ({selectedIds.length} selected ·{" "}
            {pickPhoneRecipients(rsvps, "selected", selectedIds).length} with phone)
          </option>
          <option value="attending">Everyone who’s coming (with a phone)</option>
          <option value="all">Everyone with a phone on file</option>
          <option value="incomplete">Started RSVP but didn’t finish (with phone)</option>
        </select>
        <p className="mt-2 text-xs text-violet-400 leading-relaxed">
          Invalid or too-short numbers are dropped automatically. Duplicates are merged.
        </p>
      </label>

      <p className="text-sm text-neon-teal">
        <strong className="text-white">{phones.length}</strong> unique number
        {phones.length === 1 ? "" : "s"} ready to text
        {recipients.length !== phones.length && recipients.length > 0
          ? ` (${recipients.length} RSVPs — duplicates merged)`
          : ""}
      </p>
      {phones.length === 0 && (
        <p className="text-sm text-neon-gold leading-relaxed">
          No usable numbers here. Try{" "}
          <strong className="text-white font-semibold">Everyone with a phone on file</strong>, or
          confirm phones on the RSVP tab.
        </p>
      )}
      {phones.length > 0 && (
        <ul className="text-xs text-violet-300 space-y-1 font-mono">
          {previewLines.map(({ phone, label }) => (
            <li key={phone}>
              <span className="text-violet-200">{label}</span>{" "}
              <span className="text-neon-teal">{phone}</span>
            </li>
          ))}
          {phones.length > previewLines.length && (
            <li className="text-violet-400">…and {phones.length - previewLines.length} more</li>
          )}
        </ul>
      )}
      {missingPhoneCount > 0 && (
        <p className="text-xs text-violet-400 leading-relaxed">
          {missingPhoneCount} RSVPs in this audience have no usable phone number — they’re not included.
        </p>
      )}

      {sendMode === "group" && groupBatchesCollapsedToOne && (
        <p className="text-xs text-neon-gold leading-relaxed border border-neon-gold/30 rounded px-3 py-2">
          Your message is so long that each link only fits <strong className="text-white">one</strong>{" "}
          number — it will feel like one-by-one. Shorten the text above or use{" "}
          <strong className="text-white">One at a time</strong> instead.
        </p>
      )}

      {sendMode === "group" && groupNeedsBatches && !groupBatchesCollapsedToOne && (
        <p className="text-xs text-neon-gold leading-relaxed">
          <strong className="text-white">{stablePhoneGroups.length} batches</strong> (about{" "}
          {GROUP_SMS_BATCH_SIZE} numbers each). Membership is frozen on this device — guests you
          already grouped won’t move when new phones show up.
        </p>
      )}

      {sendMode === "group" && activeGroupBatch && phones.length > 0 && (
        <p className="text-sm text-neon-teal">
          <strong className="text-white">
            {groupBatchStarted && !groupBatchFinished
              ? `This batch: ${activeGroupBatch.phones.length} numbers`
              : groupNeedsBatches
                ? `Batch 1 will open with ${groupBatches[0]!.phones.length} numbers`
                : `This group text: ${activeGroupBatch.phones.length} numbers`}
          </strong>
          {groupNeedsBatches ? (
            <span className="text-violet-300">
              {" "}
              ({groupBatchFinished
                ? `${groupBatches.length} batches done`
                : `${groupBatchIndex + 1} of ${groupBatches.length} batches`}
              )
            </span>
          ) : null}
          {canLaunchMessages && activeGroupBatchAddressCount > 0 ? (
            <span className="block text-xs text-violet-400 mt-1">
              Link includes {activeGroupBatchAddressCount} address
              {activeGroupBatchAddressCount === 1 ? "" : "es"} in{" "}
              <code className="text-neon-teal">addresses=</code>
            </span>
          ) : null}
        </p>
      )}

      {sendMode === "group" ? (
        <div className="text-sm text-violet-200 leading-relaxed space-y-2">
          {groupBatches.length === 0 ? (
            <p>No numbers in this audience.</p>
          ) : groupNeedsBatches ? (
            <>
              <p>
                Tap <strong className="text-white font-semibold">Open batch 1 of {groupBatches.length}</strong>{" "}
                (or any batch below). Wait for every name to load in To, tap Send, then use{" "}
                <strong className="text-white font-semibold">Next batch</strong> when you’re ready for
                the next thread.
              </p>
              <p className="text-xs text-violet-400 leading-relaxed">
                Group batches do not auto-advance when you return here — only one-at-a-time mode does.
              </p>
              {groupBatchStarted && (
                <p className="text-neon-teal">
                  <strong className="text-white">
                    {groupBatchFinished
                      ? `Finished — ${groupBatches.length} of ${groupBatches.length} batches`
                      : `Batch ${groupBatchIndex + 1} of ${groupBatches.length}`}
                  </strong>
                  {!groupBatchFinished && groupBatches[groupBatchIndex] ? (
                    <>
                      {" "}
                      —{" "}
                      <span className="text-violet-300">
                        {groupBatches[groupBatchIndex]!.phones.length} guests
                      </span>
                    </>
                  ) : null}
                </p>
              )}
            </>
          ) : (
            <p>
              Tap <strong className="text-white font-semibold">Open group text</strong>, wait for
              contacts to load, then Send. If it fails, use One at a time instead.
            </p>
          )}
        </div>
      ) : null}

      {sendMode === "group" && stablePhoneGroups.length > 1 && !groupBatchesCollapsedToOne && (
        <div className="space-y-3 border border-violet-500/30 rounded-lg p-3">
          <p className="text-xs text-violet-300 font-semibold tracking-wide">
            Who’s in each batch (saved on this phone)
          </p>
          {stablePhoneGroups.map((group, i) => (
            <div key={`stable-batch-${i}`}>
              <p className="text-xs text-neon-teal mb-1">
                Batch {i + 1}{" "}
                <span className="text-violet-400">({group.length} guest{group.length === 1 ? "" : "s"})</span>
              </p>
              <ul className="text-xs text-violet-300 space-y-0.5 font-mono pl-1">
                {group.map((phone) => (
                  <li key={phone}>
                    <span className="text-violet-200">{labelForPhone(phone)}</span>{" "}
                    <span className="text-neon-teal">{phone}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {sendMode === "one-by-one" ? (
        <div className="text-sm text-violet-200 leading-relaxed space-y-2">
          <p>
            Edit the message above, then tap{" "}
            <strong className="text-white font-semibold">Start one-at-a-time texts</strong>. Messages
            opens for <strong className="text-white">guest 1 only</strong> — tap Send, then return for
            guest 2 (same message).
          </p>
          <p className="text-xs text-violet-400 leading-relaxed">
            Auto-advance runs when you return to this tab. Use Next or Skip if the next chat doesn’t
            open.
          </p>
          {oneByOneStarted && phones.length > 0 && (
            <p className="text-neon-teal">
              <strong className="text-white">
                {oneByOneFinished
                  ? `Finished — ${phones.length} of ${phones.length}`
                  : `${oneByOneIndex + 1} of ${phones.length}`}
              </strong>
              {currentPhone && !oneByOneFinished ? (
                <>
                  {" "}
                  — <span className="text-white">{labelForPhone(currentPhone)}</span>{" "}
                  <span className="text-violet-400 text-xs">({currentPhone})</span>
                </>
              ) : null}
            </p>
          )}
        </div>
      ) : null}

      {detected === "android" && (
        <label className="inline-flex items-center gap-2 text-xs text-violet-300">
          <input
            type="checkbox"
            checked={forceIosLink}
            onChange={(e) => setForceIosLink(e.target.checked)}
          />
          Build iPhone-style links (copy and open on Kathy’s iPhone — not for sending from this Android)
        </label>
      )}

      <div className="flex flex-wrap gap-2">
        {sendMode === "group" ? (
          <>
            {groupBatches.length <= 1 ? (
              <button
                type="button"
                className={canLaunchMessages ? "btn-green-solid disabled:opacity-50" : "btn-pink-outline"}
                disabled={groupBatches.length === 0}
                onClick={() => {
                  const url = groupBatches[0]?.url ?? "";
                  if (!url) return;
                  if (canLaunchMessages) openGroupBatchAt(0);
                  else void copy(url, "SMS link copied — paste into Safari on Kathy’s iPhone");
                }}
              >
                {canLaunchMessages ? "Open group text" : "Copy group SMS link"}
              </button>
            ) : (
              groupBatches.map((batch, i) => (
                <button
                  key={`batch-${i}-${batch.phones.length}`}
                  type="button"
                  className={
                    canLaunchMessages ? "btn-green-solid disabled:opacity-50 text-sm" : "btn-pink-outline text-xs"
                  }
                  disabled={!batch.url}
                  onClick={() => {
                    if (canLaunchMessages) openGroupBatchAt(i);
                    else
                      void copy(
                        batch.url,
                        `Batch ${i + 1}/${groupBatches.length} link copied — open on Kathy’s iPhone`,
                      );
                  }}
                >
                  {canLaunchMessages
                    ? `Open batch ${i + 1} of ${groupBatches.length} (${batch.phones.length} guests)`
                    : `Copy batch ${i + 1}/${groupBatches.length} link`}
                </button>
              ))
            )}
            {groupNeedsBatches && groupBatchStarted && canLaunchMessages && (
              <button
                type="button"
                className="btn-pink-outline text-xs disabled:opacity-50"
                disabled={groupBatches.length === 0 || atLastBatch}
                onClick={() => advanceGroupBatch(true)}
              >
                Next batch
              </button>
            )}
          </>
        ) : (
          <>
            {canLaunchMessages ? (
              <button
                type="button"
                className="btn-green-solid disabled:opacity-50"
                disabled={!singleSmsUrl || phones.length === 0}
                onClick={() => openOneByOneAt(oneByOneIndex)}
              >
                {oneByOneStarted ? "Open Messages (1 guest)" : "Start one-at-a-time (1 guest each)"}
              </button>
            ) : (
              <button
                type="button"
                className="btn-green-solid disabled:opacity-50"
                disabled={!singleSmsUrl || phones.length === 0}
                onClick={() =>
                  void copy(singleSmsUrl!, "Guest 1 SMS link copied — paste into Safari on Kathy’s iPhone")
                }
              >
                Copy link for guest 1
              </button>
            )}
            {oneByOneStarted && canLaunchMessages && (
              <>
                <button
                  type="button"
                  className="btn-pink-outline text-xs disabled:opacity-50"
                  disabled={phones.length === 0 || atLastGuest}
                  onClick={() => advanceOneByOne(true)}
                >
                  Next guest
                </button>
                <button
                  type="button"
                  className="btn-pink-outline text-xs disabled:opacity-50"
                  disabled={phones.length === 0 || atLastGuest}
                  onClick={skipOneByOne}
                >
                  Skip
                </button>
              </>
            )}
          </>
        )}
        <button
          type="button"
          className="btn-pink-outline text-xs disabled:opacity-50"
          disabled={phones.length === 0}
          onClick={() => void copy(formatPhonesForClipboard(phones), "Phone numbers copied (one per line)")}
        >
          Copy numbers
        </button>
        <button
          type="button"
          className="btn-pink-outline text-xs disabled:opacity-50"
          disabled={phones.length === 0}
          onClick={() =>
            void copy(
              formatPhonesCommaSeparated(phones),
              "Comma-separated numbers copied — paste into Messages “To”",
            )
          }
        >
          Copy comma-separated
        </button>
        {sendMode === "group" && groupBatches[0]?.url && (
          <button
            type="button"
            className="btn-pink-outline text-xs disabled:opacity-50"
            onClick={() =>
              void copy(
                groupBatches[0]!.url,
                groupNeedsBatches
                  ? "Batch 1 link copied — open on Kathy’s phone"
                  : "SMS link copied — open on Kathy’s phone",
              )
            }
          >
            {groupNeedsBatches ? "Copy batch 1 link" : "Copy SMS link"}
          </button>
        )}
        {sendMode === "one-by-one" && singleSmsUrl && (
          <button
            type="button"
            className="btn-pink-outline text-xs disabled:opacity-50"
            onClick={() => void copy(singleSmsUrl, "Current guest SMS link copied")}
          >
            Copy current link
          </button>
        )}
      </div>

      {sendMode === "group" &&
        groupBatches.length === 1 &&
        phones.length > 0 &&
        phones.length <= 8 && (
          <p className="text-[10px] text-violet-400 break-all">
            Preview link: {groupBatches[0]?.url}
          </p>
        )}
      {sendMode === "one-by-one" && singleSmsUrl && phones.length <= 8 && (
        <p className="text-[10px] text-violet-400 break-all">Preview link: {singleSmsUrl}</p>
      )}
    </section>
  );
}