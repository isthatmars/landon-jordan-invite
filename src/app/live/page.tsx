import type { Metadata } from "next";
import { LiveCountdown } from "@/components/LiveCountdown";
import { LiveGallery } from "@/components/LiveGallery";
import { LiveUpload } from "@/components/LiveUpload";
import { resolvePartyCalendarFacts } from "@/lib/party-calendar";
import { getLiveWindowState, liveUploadPublicUrl } from "@/lib/live-window";
import { partySiteUrl } from "@/lib/notifications";
import { getStore } from "@/lib/store";
import "../live.css";

export const dynamic = "force-dynamic";

const liveUrl = liveUploadPublicUrl();

export const metadata: Metadata = {
  title: "Live Gallery Upload · Landon & Jordan",
  description:
    "Scan the QR and share party photos & videos to Landon & Jordan’s live event gallery.",
  openGraph: {
    title: "Live Gallery Upload · Landon & Jordan",
    description: "Share photos & videos from the party weekend.",
    url: "/live",
  },
  alternates: { canonical: "/live" },
  robots: { index: false, follow: false },
};

export default async function LivePage() {
  const windowState = getLiveWindowState();
  const siteUrl = partySiteUrl();
  const store = await getStore();
  const partyStartIso = resolvePartyCalendarFacts(store.content).startLocal.toISOString();

  return (
    <main className="live-page">
      <div className="live-sky" aria-hidden />
      <header className="live-banner">
        <p className="live-banner-brand">Landon &amp; Jordan</p>
        <p className="live-banner-sub">80s Birthday Party · Live uploads</p>
        <LiveCountdown partyStartIso={partyStartIso} />
        <p className="live-reminder">
          Reminder: check back after the party to see what everyone uploaded.
        </p>
      </header>
      <LiveGallery />
      <LiveUpload window={windowState} siteUrl={siteUrl} />
      <footer className="live-footer">
        <p>
          {windowState.open
            ? "Uploads go to the party gallery for a quick host check."
            : liveUrl.replace(/^https?:\/\//, "")}
        </p>
      </footer>
    </main>
  );
}
