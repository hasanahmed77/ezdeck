import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { makePdf } from "./fixtures";
import { newUserWithProfile } from "./helpers";

function db() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false },
  });
}

async function opensFor(username: string, slug: string) {
  const { data: owner } = await db()
    .from("profiles")
    .select("id")
    .eq("username", username)
    .single();
  const { data: folder } = await db()
    .from("folders")
    .select("id")
    .eq("owner_id", owner!.id)
    .eq("slug", slug)
    .single();
  const { count } = await db()
    .from("presentation_opens")
    .select("*", { count: "exact", head: true })
    .eq("folder_id", folder!.id);
  return count ?? 0;
}

test("presentations are counted, and admins see usage", async ({ page, browser }) => {
  const { username } = await newUserWithProfile(page);
  await page.goto("/dashboard/new");
  await page.getByLabel("FOLDER NAME").fill("talk");
  await page.getByRole("button", { name: "Create folder" }).click();
  await page
    .getByLabel("Choose files to upload")
    .setInputFiles([{ name: "Deck.pdf", mimeType: "application/pdf", buffer: makePdf(2) }]);
  await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(1, {
    timeout: 30_000,
  });
  expect(await opensFor(username, "talk")).toBe(0);

  // A visitor presents: one count, with nothing about the visitor stored.
  const pc = await (await browser.newContext()).newPage();
  await pc.goto(`/${username}/talk/1`);
  await expect(pc.getByRole("img", { name: "Page 1 of 2" })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => opensFor(username, "talk")).toBe(1);
  // Opening it again is another presentation.
  await pc.goto(`/${username}/talk`);
  await pc.getByRole("link", { name: "Present" }).click();
  await expect(pc.getByRole("img", { name: "Page 1 of 2" })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => opensFor(username, "talk")).toBe(2);

  // The owner can't see usage; an admin can (admins are set from SQL only).
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Usage" })).toHaveCount(0);
  await db().from("profiles").update({ is_admin: true }).eq("username", username);
  await page.goto("/admin");
  const usage = page.getByRole("table");
  await expect(usage.getByRole("rowheader", { name: "Presentations opened" })).toBeVisible();
  const row = usage.getByRole("row", { name: /Presentations opened/ });
  const allTime = Number(await row.getByRole("cell").last().textContent());
  expect(allTime).toBeGreaterThanOrEqual(2);
});
