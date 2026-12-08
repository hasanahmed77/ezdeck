"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { buttonStyles } from "@/components/ui";
import type { FileKind } from "@/lib/files";
import { presentationOpened } from "./actions";
import { OfficeDeck } from "./office-deck";
import { PdfDeck } from "./pdf-deck";

type Props = {
  base: string;
  slug: string;
  n: number;
  total: number;
  file: { name: string; kind: FileKind; label: string };
  url: string | null;
  downloadHref: string;
  /** G-01: the folder link and its QR code (SVG from the server), for the room to scan. */
  qr?: { svg: string; link: string };
  /** G-03: count this presentation (no visitor data). Left out for the dev-only test page. */
  track?: { username: string; slug: string };
};

/**
 * Full-screen presenting. Keys: ← → / Space / PageUp PageDown move through a PDF's pages (and stop
 * at its ends: arrows never switch files), 1–9 jump to a file, F toggles full screen, Q shows the
 * folder's QR code, Esc goes back to the folder. The ‹ › buttons in the header switch files too.
 */
export function PresentView({ base, slug, n, total, file, url, downloadHref, qr, track }: Props) {
  const router = useRouter();

  // G-03: one count per file opened. The ref keeps React's development double-run from counting
  // twice; switching files remounts this view (keyed by file), which counts the next one.
  const counted = useRef(false);
  useEffect(() => {
    if (!track || counted.current) return;
    counted.current = true;
    void presentationOpened(track.username, track.slug, n);
  }, [track, n]);
  const stage = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [showQr, setShowQr] = useState(false);

  const goFile = useCallback(
    (target: number) => {
      if (target >= 1 && target <= total && target !== n) router.push(`${base}/${target}`);
    },
    [base, n, router, total],
  );

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen();
  }, []);

  // Clicking anything on our page takes the keys back from an Office deck (office-deck.tsx), and
  // they can't be handed back. So the full screen buttons act on mouse down and cancel the press,
  // which keeps focus where it was. Keyboard presses (no mouse down) still come through onClick.
  const fullscreenButton = {
    onMouseDown: (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      toggleFullscreen();
    },
    onClick: (e: React.MouseEvent) => {
      if (e.detail === 0) toggleFullscreen();
    },
  };

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // File-level keys.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const digit = Number(e.key);
      if (Number.isInteger(digit) && digit >= 1 && digit <= 9) return goFile(digit);
      if (e.key === "f" || e.key === "F") return toggleFullscreen();
      if ((e.key === "q" || e.key === "Q") && qr) return setShowQr(true);
      if (e.key === "Escape" && !document.fullscreenElement) return router.push(base);
      // Page keys belong to the file: PdfDeck for PDFs, Microsoft's viewer for Office files.
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [base, goFile, qr, router, toggleFullscreen]);

  return (
    <div ref={stage} className="flex min-h-dvh flex-1 flex-col bg-black text-ink">
      <div
        className={`flex h-12 shrink-0 items-center gap-4 border-b border-ink/20 px-4 lg:px-6 ${fullscreen ? "hidden" : ""}`}
      >
        <Link href={base} className="font-mono text-sm text-ink/70 hover:text-ink">
          ← {slug}
        </Link>
        <span className="min-w-0 flex-1 truncate text-sm">
          {total > 1 ? (
            <span className="font-mono text-ink/60">
              <FileStep href={n > 1 ? `${base}/${n - 1}` : null} label="Previous file">
                ‹
              </FileStep>
              File {n} of {total}
              <FileStep href={n < total ? `${base}/${n + 1}` : null} label="Next file">
                ›
              </FileStep>
              ·{" "}
            </span>
          ) : null}
          {file.name}
        </span>
        {qr ? (
          <button
            type="button"
            onClick={() => setShowQr(true)}
            aria-label="Show QR code"
            title="QR code for this folder (Q)"
            className="grid size-8 cursor-pointer place-items-center border border-ink/40 hover:bg-ink/10"
          >
            <QrIcon />
          </button>
        ) : null}
        <a href={downloadHref} className="font-mono text-xs text-ink/70 hover:text-ink">
          Download
        </a>
        {file.kind !== "other" ? (
          <button
            type="button"
            {...fullscreenButton}
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            title={fullscreen ? "Exit full screen" : "Full screen"}
            className="grid size-8 cursor-pointer place-items-center border border-ink/40 hover:bg-ink/10"
          >
            <FullscreenIcon exit={fullscreen} />
          </button>
        ) : null}
      </div>

      {showQr && qr ? <QrOverlay qr={qr} onClose={() => setShowQr(false)} /> : null}
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {fullscreen ? (
          <button
            type="button"
            {...fullscreenButton}
            aria-label="Exit full screen"
            title="Exit full screen (Esc)"
            className="absolute right-3 top-3 z-10 grid size-8 cursor-pointer place-items-center bg-black/60 text-ink opacity-40 transition-opacity hover:opacity-100 focus-visible:opacity-100"
          >
            <FullscreenIcon exit />
          </button>
        ) : null}
        {file.kind === "pdf" && url ? (
          <PdfDeck url={url} />
        ) : file.kind === "image" && url ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived URL; no optimizer
          <img src={url} alt={file.name} className="max-h-full max-w-full object-contain" />
        ) : file.kind === "video" && url ? (
          <video src={url} controls autoPlay className="max-h-full max-w-full" />
        ) : file.kind === "office" && url ? (
          <OfficeDeck url={url} name={file.name} />
        ) : (
          <div className="max-w-md px-6 text-center">
            <p className="font-mono text-sm text-ink/60">{file.label}</p>
            <p className="mt-2 text-2xl font-bold">{file.name}</p>
            <p className="mt-3 text-ink/70">
              Keynote and OpenDocument files can&apos;t be shown in the browser. Download it and
              open it in Keynote or LibreOffice.
            </p>
            <a
              href={downloadHref}
              className={buttonStyles({ variant: "accent", size: "lg", className: "mt-6" })}
            >
              Download {file.label}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

/** Four corners pointing out (enter) or in (exit). */
function FullscreenIcon({ exit }: { exit: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-4 fill-none stroke-current"
      strokeWidth={1.5}
      strokeLinecap="square"
    >
      {exit ? (
        <path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" />
      ) : (
        <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />
      )}
    </svg>
  );
}

/** ‹ or › beside "File 2 of 3": a link to the neighbouring file, or a dimmed mark at the ends. */
function FileStep({
  href,
  label,
  children,
}: {
  href: string | null;
  label: string;
  children: React.ReactNode;
}) {
  const box = "inline-block w-6 text-center";
  return href ? (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className={`${box} text-ink hover:text-accent`}
    >
      {children}
    </Link>
  ) : (
    <span aria-hidden className={`${box} text-ink/25`}>
      {children}
    </span>
  );
}

/**
 * G-01: the folder's QR code, as big as the screen allows, for the room to scan. While it's open
 * it takes every key (so arrows don't move the slides behind it); Esc or Q closes it.
 */
function QrOverlay({ qr, onClose }: { qr: { svg: string; link: string }; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    function onKey(e: KeyboardEvent) {
      e.stopImmediatePropagation();
      if (e.key === "Escape" || e.key === "q" || e.key === "Q") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="QR code for this folder"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-black/95 p-6"
    >
      <div
        role="img"
        aria-label={`QR code for ${qr.link}`}
        data-testid="present-qr"
        className="aspect-square w-[min(70vh,80vw)] bg-white [&>svg]:size-full"
        // Our own SVG from qrSvg(): generated on the server from the folder link.
        dangerouslySetInnerHTML={{ __html: qr.svg }}
      />
      <p className="font-mono text-[clamp(16px,2.6vw,28px)] break-all text-ink">
        {qr.link.replace(/^https?:\/\//, "")}
      </p>
      <button
        ref={close}
        type="button"
        onClick={onClose}
        className="cursor-pointer border border-ink/40 px-4 py-2 font-mono text-sm text-ink/80 hover:bg-ink/10"
      >
        Close <span className="text-ink/50">Esc</span>
      </button>
    </div>
  );
}

function QrIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-4 fill-none stroke-current"
      strokeWidth={1.5}
    >
      <path d="M2 2h4v4H2zM10 2h4v4h-4zM2 10h4v4H2z" />
      <path d="M10 10h1.5v1.5H10zM12.5 12.5H14V14h-1.5zM10 13h1M13 10h1" strokeLinecap="square" />
    </svg>
  );
}
