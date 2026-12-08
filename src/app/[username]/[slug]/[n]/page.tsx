import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AppHeader } from "@/components/ui";
import { qrSvg } from "@/lib/qr";
import { folderUrl } from "@/lib/site";
import { getPublicFolder, officeViewerSource, signPublicFile } from "@/lib/viewer";
import { Unavailable } from "../unavailable";
import { PresentView } from "./present-view";

export async function generateMetadata({
  params,
}: PageProps<"/[username]/[slug]/[n]">): Promise<Metadata> {
  return { title: `${(await params).slug} · ${(await params).n}` };
}

/** Present mode: one file, full screen, keyboard-driven. */
export default function PresentPage({ params }: PageProps<"/[username]/[slug]/[n]">) {
  return (
    <Suspense fallback={<div className="flex-1 bg-black" />}>
      <Present params={params} />
    </Suspense>
  );
}

async function Present({ params }: { params: PageProps<"/[username]/[slug]/[n]">["params"] }) {
  await connection();
  const { username, slug, n: rawN } = await params;
  const folder = await getPublicFolder(username, slug);
  if (folder.state === "missing") notFound();
  if (folder.state !== "ok") {
    return (
      <>
        <AppHeader />
        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10 lg:px-12 lg:py-16">
          <Unavailable username={folder.username} slug={folder.slug} reason={folder.state} />
        </main>
      </>
    );
  }

  const n = Number(rawN);
  const file = Number.isInteger(n) ? folder.files[n - 1] : undefined;
  if (!file) notFound();

  const base = `/${folder.username}/${folder.slug}`;
  const link = folderUrl(folder.username, folder.slug);
  const url =
    file.kind === "other"
      ? null
      : file.kind === "office"
        ? await officeViewerSource(username, slug, file.id)
        : await signPublicFile(username, slug, file.id);
  return (
    <PresentView
      key={file.id}
      base={base}
      slug={folder.slug}
      n={n}
      total={folder.files.length}
      file={{ name: file.name, kind: file.kind, label: file.label }}
      url={url}
      downloadHref={`${base}/files/${file.id}?download=1`}
      qr={{ svg: await qrSvg(link), link }}
      track={{ username: folder.username, slug: folder.slug }}
    />
  );
}
