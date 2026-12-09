"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildGroupSmsBatches,
  buildSingleSmsUrl,
  canOpenSmsInBrowser,
  defaultPartySmsBody,
  detectSmsClientPlatform,
  formatPhonesCommaSeparated,
  formatPhonesForClipboard,
  GROUP_SMS_BATCH_SIZE,
  normalizePhoneForSms,
  pickPhoneRecipients,
  pickSegmentRsvps,
  type SmsAudienceSegment,
  type SmsSendMode,
  uniqueSmsPhones,
} from "@/lib/sms-deep-link";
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

  const groupBatches = useMemo(
    () => buildGroupSmsBatches({ phones, body, platform }),
    [phones, body, platform],
  );
  const groupNeedsBatches = groupBatches.length > 1;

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

  const openGroupMessages = (url: string) => {
    if (!url) {
      onFlash("No phone numbers in this group", "warn");
      return;
    }
    openSmsUrl(url);
  };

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
          <strong className="text-white font-semibold">One by one</strong> below (most reliable), or
          group mode’s smaller batches.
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
            <strong className="text-white font-semibold">One by one (recommended)</strong> — private
            text to each guest. Delivery usually works even when a big group thread won’t Send. After
            each Send, return to this page and the next guest opens automatically.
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
            <strong className="text-white font-semibold">Group chat</strong> — one MMS thread per
            batch (about {GROUP_SMS_BATCH_SIZE} people max). Good for a short list; if Send still
            fails, switch back to One by one.
          </span>
        </label>
      </fieldset>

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

      {sendMode === "group" && groupNeedsBatches && (
        <p className="text-xs text-neon-gold leading-relaxed">
          Split into <strong className="text-white">{groupBatches.length} batches</strong> so each
          group is small enough for Send to succeed. Text batch 1, come back, then batch 2, and so on.
        </p>
      )}

      {sendMode === "group" ? (
        <div className="text-sm text-violet-200 leading-relaxed space-y-2">
          {groupBatches.length === 0 ? (
            <p>No numbers in this audience.</p>
          ) : groupNeedsBatches ? (
            <p>
              Tap <strong className="text-white font-semibold">Open batch 1 of {groupBatches.length}</strong>{" "}
              (then 2, 3, …). Wait for every name to load in To, then tap Send. If Send fails, try the
              next batch or switch to One by one.
            </p>
          ) : (
            <p>
              Tap <strong className="text-white font-semibold">Open group text</strong>, wait for
              contacts to load, then Send. If it fails, use One by one instead.
            </p>
          )}
        </div>
      ) : (
        <div className="text-sm text-violet-200 leading-relaxed space-y-2">
          <p>
            Edit the message above, then tap{" "}
            <strong className="text-white font-semibold">Start one-by-one texts</strong>. Messages
            opens for guest 1 — tap Send there, then return to this page for guest 2 (same message).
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
      )}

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
          groupBatches.length <= 1 ? (
            <button
              type="button"
              className={canLaunchMessages ? "btn-green-solid disabled:opacity-50" : "btn-pink-outline"}
              disabled={groupBatches.length === 0}
              onClick={() => {
                const url = groupBatches[0]?.url ?? "";
                if (!url) return;
                if (canLaunchMessages) openGroupMessages(url);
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
                  if (canLaunchMessages) openGroupMessages(batch.url);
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
          )
        ) : (
          <>
            {canLaunchMessages ? (
              <button
                type="button"
                className="btn-green-solid disabled:opacity-50"
                disabled={!singleSmsUrl || phones.length === 0}
                onClick={() => openOneByOneAt(oneByOneIndex)}
              >
                {oneByOneStarted ? "Open Messages for this guest" : "Start one-by-one texts"}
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