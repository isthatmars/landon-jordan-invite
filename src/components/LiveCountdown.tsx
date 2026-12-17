"use client";

import { useEffect, useState } from "react";

type Parts = {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
};

function splitRemaining(ms: number): Parts {
  const totalMs = Math.max(0, ms);
  const days = Math.floor(totalMs / 86_400_000);
  const hours = Math.floor((totalMs % 86_400_000) / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const seconds = Math.floor((totalMs % 60_000) / 1000);
  return { days, hours, minutes, seconds, totalMs };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

type Props = {
  /** ISO timestamp for party start (America/New_York wall time converted to UTC). */
  partyStartIso: string;
};

/**
 * Client countdown to party start. Shows “party in X days” plus h/m/s,
 * then “It’s party time” once the start instant passes.
 */
export function LiveCountdown({ partyStartIso }: Props) {
  const startMs = Date.parse(partyStartIso);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!Number.isFinite(startMs)) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [startMs]);

  if (!Number.isFinite(startMs)) return null;

  const remaining = startMs - now;
  if (remaining <= 0) {
    return (
      <div className="live-countdown live-countdown--live" role="status" aria-live="polite">
        <p className="live-countdown-headline">It’s party time</p>
        <p className="live-countdown-sub">Share photos &amp; videos below</p>
      </div>
    );
  }

  const parts = splitRemaining(remaining);
  const dayLabel = parts.days === 1 ? "day" : "days";

  return (
    <div className="live-countdown" role="timer" aria-live="off" aria-atomic="true">
      <p className="live-countdown-headline">
        Party in <span className="live-countdown-days">{parts.days}</span> {dayLabel}
      </p>
      <div className="live-countdown-units" aria-label={`${parts.days} days ${parts.hours} hours ${parts.minutes} minutes ${parts.seconds} seconds`}>
        <div className="live-countdown-unit">
          <span className="live-countdown-value">{parts.days}</span>
          <span className="live-countdown-label">days</span>
        </div>
        <span className="live-countdown-sep" aria-hidden>
          :
        </span>
        <div className="live-countdown-unit">
          <span className="live-countdown-value">{pad2(parts.hours)}</span>
          <span className="live-countdown-label">hrs</span>
        </div>
        <span className="live-countdown-sep" aria-hidden>
          :
        </span>
        <div className="live-countdown-unit">
          <span className="live-countdown-value">{pad2(parts.minutes)}</span>
          <span className="live-countdown-label">min</span>
        </div>
        <span className="live-countdown-sep" aria-hidden>
          :
        </span>
        <div className="live-countdown-unit">
          <span className="live-countdown-value">{pad2(parts.seconds)}</span>
          <span className="live-countdown-label">sec</span>
        </div>
      </div>
    </div>
  );
}
