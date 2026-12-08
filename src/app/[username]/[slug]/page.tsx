import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { AppHeader, buttonStyles, LogoMark, Skeleton, SkeletonRows } from "@/components/ui";
import { timeLeft } from "@/lib/expiry";
import { formatBytes } from "@/lib/files";
import { qrSvg } from "@/lib/qr";
import { folderUrl, SITE_HOST } from "@/lib/site";
import { getPublicFolder } from "@/lib/viewer";
import { KeyboardNav } from "./keyboard-nav";
import { ReportLink } from "./report-link";
import { Unavailable } from "./unavailable";

export async function generateMetadata({
  params,
}: PageProps<"/[username]/[slug]">): Promise<Metadata> {
  return { title: (await params).slug };
}

/** The public folder page: what the class sees on the teacher's PC. No login, big targets. */
export default function PublicFolderPage({ params }: PageProps<"/[username]/[slug]">) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 py-10 lg:px-12 lg:py-16">
        <Suspense
          fallback={
            <>
              <Skeleton className="h-5 w-64" />
              <Skeleton className="mt-3 h-20 w-80 max-w-full" />
              <div className="mt-12">
                <SkeletonRows rows={2} />
              </div>
            </>
          }
        >
          <Folder params={params} />
        </Suspense>
      </main>
    </>
  );
}

async function Folder({ params }: { params: PageProps<"/[username]/[slug]">["params"] }) {
  await connection(); // always fresh: expiry and files can change any moment
  const { username, slug } = await params;
  const folder = await getPublicFolder(username, slug);
  if (folder.state === "missing") notFound();
  if (folder.state !== "ok") {
    return <Unavailable username={folder.username} slug={folder.slug} reason={folder.state} />;
  }

  const base = `/${folder.username}/${folder.slug}`;
  const link = folderUrl(folder.username, folder.slug);
  const qr = await qrSvg(link);
  return (
    <>
      <p className="font-mono text-lg text-muted">
        {SITE_HOST}/{folder.username}/
      </p>
      <h1 className="mt-1 font-mono text-[clamp(48px,9vw,112px)] leading-none font-bold tracking-[-0.04em] break-all">
        {folder.slug}
      </h1>

      {folder.files.length === 0 ? (
        <p className="mt-12 border-t-[1.5px] border-ink pt-6 text-lg text-muted">
          This folder is empty for now.
        </p>
      ) : (
        <>
          <ol aria-label="Files" className="mt-12 border-t-[1.5px] border-ink">
            {folder.files.map((f, i) => {
              const n = i + 1;
              const presentable = f.kind !== "other";
              return (
                <li
                  key={f.id}
                  className="flex flex-wrap items-center gap-x-7 gap-y-4 border-b-[1.5px] border-ink py-6"
                >
                  <span
                    aria-hidden="true"
                    className="w-10 font-mono text-[40px] leading-none font-bold text-accent-text"
                  >
                    {n}
                  </span>
                  <div className="min-w-0 flex-[999_1_280px]">
                    <p className="text-[clamp(22px,2.4vw,30px)] font-bold tracking-[-0.02em] break-words">
                      {f.name}
                    </p>
                    <p className="mt-1 font-mono text-sm text-muted">
                      {f.label} · {formatBytes(f.sizeBytes)}
                    </p>
                  </div>
                  <div className="flex flex-auto justify-end gap-2.5">
                    {presentable ? (
                      <Link
                        href={`${base}/${n}`}
                        prefetch
                        className={buttonStyles({ size: "lg", className: "h-16 px-7 text-lg" })}
                      >
                        Present
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          aria-hidden="true"
                        >
                          <path d="M5 12h14M13 6l6 6-6 6" />
                        </svg>
                      </Link>
                    ) : (
                      <a
                        href={`${base}/files/${f.id}?download=1`}
                        className={buttonStyles({ size: "lg", className: "h-16 px-7 text-lg" })}

                        aria-label={`Download ${f.name}`}
                      >
                        Download
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          aria-hidden="true"
                        >
                          <path d="M12 4v12M6 10l6 6 6-6M4 20h16" />
                        </svg>
                      </a>
                    )}
                    {presentable ? (
                      <a
                        href={`${base}/files/${f.id}?download=1`}
                        aria-label={`Download ${f.name}`}
                        className={buttonStyles({
                          variant: "secondary",
                          size: "icon",
                          className: "size-16",
                        })}
                      >
                        <svg
                          width="22"
                          height="22"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          aria-hidden="true"
                        >
                          <path d="M12 4v12M6 10l6 6 6-6M4 20h16" />
                        </svg>
                      </a>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="mt-5 hidden font-mono text-sm text-muted lg:block">
            Press <Kbd>1</Kbd>
            {folder.files.length > 1 ? (
              <>
                –<Kbd>{Math.min(folder.files.length, 9)}</Kbd>
              </>
            ) : null}{" "}
            to present. <Kbd>Esc</Kbd> to come back.
          </p>
          <KeyboardNav base={base} count={folder.files.length} />
        </>
      )}

      <div className="flex-1" />
      <div className="mt-16 flex flex-wrap items-end justify-between gap-4">
        <div className="text-sm text-muted">
          <p>This link: {timeLeft(folder.expiresAt)}. Nothing is saved on this computer.</p>
          {/* G-02: every viewer is a potential user. Only here: never in present mode, on the
              projector, or on PIN, expired and removed pages. */}
          <Link
            href="/"
            className="mt-2 inline-flex items-center gap-1.5 font-mono text-xs text-muted hover:text-ink"
          >
            <LogoMark className="size-3" />
            Shared with ezdeck · make your own
          </Link>
        </div>
        <div className="flex flex-col items-end gap-4">
          {/* G-01: on the projector, the room scans this instead of typing the link. Phones
              already have the link, so it's for larger screens. */}
          <figure className="hidden flex-col items-end gap-2 md:flex">
            <div
              role="img"
              aria-label={`QR code for ${link}`}
              data-testid="folder-qr"
              className="size-32 bg-white [&>svg]:size-full"
              // Our own SVG from qrSvg(): generated on the server from the folder link.
              dangerouslySetInnerHTML={{ __html: qr }}
            />
            <figcaption className="font-mono text-xs text-muted">Scan for these slides</figcaption>
          </figure>
          <ReportLink username={folder.username} slug={folder.slug} />
        </div>
      </div>
    </>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="border border-ink px-1.5 text-ink">{children}</kbd>;
}
