"use server";

import { log } from "@/lib/log";
import { recordPresentation } from "@/lib/viewer";

/** G-03: called once when present mode opens a file. Counting must never break presenting. */
export async function presentationOpened(username: string, slug: string, n: number) {
  try {
    await recordPresentation(username, slug, n);
  } catch (error) {
    log.error("presentation_count_failed", error, { username, slug, n });
  }
}
