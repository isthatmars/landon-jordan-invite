"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type TouchEvent as ReactTouchEvent,
} from "react";

export type LiveGalleryItem = {
  id: string;
  kind: string;
  firstName: string;
  mime: string;
  isVideo: boolean;
  url: string;
  downloadUrl: string;
  createdAt: string;
};

type Props = {
  /** Optional SSR seed; client refreshes from /api/booth/gallery. */
  initialItems?: LiveGalleryItem[];
};

function displayName(raw: string): string {
  const name = (raw || "").trim();
  return name || "Guest";
}

/**
 * iPhone Photos–style strip + lightbox for approved party gallery items.
 * Horizontal swipe, name labels, in-page video, save/download.
 */
export function LiveGallery({ initialItems = [] }: Props) {
  const [items, setItems] = useState<LiveGalleryItem[]>(initialItems);
  const [loading, setLoading] = useState(!initialItems.length);
  const [active, setActive] = useState<number | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const touchX = useRef<number | null>(null);
  const labelId = useId();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/booth/gallery", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as {
          photos?: LiveGalleryItem[];
        } | null;
        if (!cancelled && Array.isArray(data?.photos)) {
          setItems(
            data.photos.filter((p) => p && typeof p.url === "string" && p.url.length > 0),
          );
        }
      } catch {
        /* keep seed */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (active == null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActive(null);
      if (event.key === "ArrowRight") {
        setActive((i) => (i == null ? i : Math.min(items.length - 1, i + 1)));
      }
      if (event.key === "ArrowLeft") {
        setActive((i) => (i == null ? i : Math.max(0, i - 1)));
      }
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [active, items.length]);

  const onLightboxTouchStart = useCallback((event: ReactTouchEvent) => {
    touchX.current = event.changedTouches[0]?.clientX ?? null;
  }, []);

  const onLightboxTouchEnd = useCallback(
    (event: ReactTouchEvent) => {
      if (touchX.current == null || active == null) return;
      const x = event.changedTouches[0]?.clientX;
      if (x == null) return;
      const delta = x - touchX.current;
      touchX.current = null;
      if (Math.abs(delta) < 48) return;
      if (delta < 0) setActive(Math.min(items.length - 1, active + 1));
      else setActive(Math.max(0, active - 1));
    },
    [active, items.length],
  );

  const current = active != null ? items[active] : null;

  return (
    <section className="live-gallery" aria-labelledby={labelId}>
      <div className="live-gallery-head">
        <p className="live-kicker" id={labelId}>
          Party gallery
        </p>
        <p className="live-gallery-hint">
          Swipe through · tap to open · save what you love
        </p>
      </div>

      {loading ? (
        <p className="live-gallery-empty">Loading party moments…</p>
      ) : items.length === 0 ? (
        <p className="live-gallery-empty">
          Approved photos &amp; videos will show up here. Come back after the party to see
          everyone’s uploads.
        </p>
      ) : (
        <div
          ref={stripRef}
          className="live-gallery-strip"
          role="list"
          tabIndex={0}
          aria-label="Party photos and videos"
        >
          {items.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="listitem"
              className="live-gallery-tile"
              onClick={() => setActive(index)}
              aria-label={`${item.isVideo ? "Video" : "Photo"} from ${displayName(item.firstName)}`}
            >
              {item.isVideo ? (
                <video
                  className="live-gallery-thumb"
                  src={item.url}
                  muted
                  playsInline
                  preload="metadata"
                  aria-hidden
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="live-gallery-thumb" src={item.url} alt="" loading="lazy" />
              )}
              {item.isVideo ? <span className="live-gallery-badge">Video</span> : null}
              <span className="live-gallery-name">{displayName(item.firstName)}</span>
            </button>
          ))}
        </div>
      )}

      {current ? (
        <div
          className="live-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`From ${displayName(current.firstName)}`}
          onClick={() => setActive(null)}
          onTouchStart={onLightboxTouchStart}
          onTouchEnd={onLightboxTouchEnd}
        >
          <div
            className="live-lightbox-inner"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="live-lightbox-bar">
              <p className="live-lightbox-name">{displayName(current.firstName)}</p>
              <div className="live-lightbox-actions">
                <a
                  className="live-lightbox-btn"
                  href={current.downloadUrl}
                  download
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Save
                </a>
                <button
                  type="button"
                  className="live-lightbox-btn live-lightbox-btn--ghost"
                  onClick={() => setActive(null)}
                >
                  Close
                </button>
              </div>
            </header>

            <div className="live-lightbox-stage">
              {current.isVideo ? (
                <video
                  key={current.id}
                  className="live-lightbox-media"
                  src={current.url}
                  controls
                  playsInline
                  autoPlay
                  preload="metadata"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={current.id}
                  className="live-lightbox-media"
                  src={current.url}
                  alt={`Upload from ${displayName(current.firstName)}`}
                />
              )}
            </div>

            <nav className="live-lightbox-nav" aria-label="Browse gallery">
              <button
                type="button"
                className="live-lightbox-btn live-lightbox-btn--ghost"
                disabled={active === 0}
                onClick={() => setActive((i) => (i == null ? i : Math.max(0, i - 1)))}
              >
                Prev
              </button>
              <span className="live-lightbox-count">
                {(active ?? 0) + 1} / {items.length}
              </span>
              <button
                type="button"
                className="live-lightbox-btn live-lightbox-btn--ghost"
                disabled={active === items.length - 1}
                onClick={() =>
                  setActive((i) => (i == null ? i : Math.min(items.length - 1, i + 1)))
                }
              >
                Next
              </button>
            </nav>
          </div>
        </div>
      ) : null}
    </section>
  );
}
