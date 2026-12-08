import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { createClient } from "@supabase/supabase-js";
import { makePdf } from "./fixtures";
import { newUserWithProfile } from "./helpers";

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false },
  });
}

/** Owner: create a folder with a 2-page PDF and a PowerPoint deck (in that order). */
async function folderWithFiles(page: Page, slug: string) {
  const owner = await newUserWithProfile(page);
  await page.goto("/dashboard/new");
  await page.getByLabel("FOLDER NAME").fill(slug);
  await page.getByRole("button", { name: "Create folder" }).click();
  await expect(page).toHaveURL(new RegExp(`/dashboard/${slug}$`));
  await page.getByLabel("Choose files to upload").setInputFiles([
    { name: "Deck.pdf", mimeType: "application/pdf", buffer: makePdf(2) },
    {
      name: "Slides.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      buffer: Buffer.from("not really a pptx, but the right extension"),
    },
  ]);
  await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2, {
    timeout: 30_000,
  });
  return owner;
}

/** Screenshots a QR code on the page and decodes it, like a phone camera would. */
async function scanQr(qr: Locator): Promise<string | undefined> {
  const png = PNG.sync.read(await qr.screenshot());
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data;
}

/** A fresh browser with no cookies: the teacher's PC. */
async function visitor(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

test("anyone can open a folder link and present a PDF with the keyboard", async ({
  page,
  browser,
}) => {
  const { username } = await folderWithFiles(page, "cse327");
  const pc = await visitor(browser);

  await pc.goto(`/${username}/cse327`);
  await expect(pc.getByRole("heading", { level: 1, name: "cse327" })).toBeVisible();
  const rows = pc.getByRole("list", { name: "Files" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Deck.pdf");
  await expect(rows.nth(0).getByRole("link", { name: "Present" })).toBeVisible();
  await expect(rows.nth(1)).toContainText("Slides.pptx");
  await expect(rows.nth(1).getByRole("link", { name: "Download Slides.pptx" })).toBeVisible();
  await expect(rows.nth(1).getByRole("link", { name: "Present" })).toBeVisible();
  await expect(pc.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
  // G-01: the room can scan the folder link instead of typing it.
  const folderLink = `${new URL(process.env.NEXT_PUBLIC_SITE_URL!).origin}/${username}/cse327`;
  expect(await scanQr(pc.getByTestId("folder-qr"))).toBe(folderLink);
  // G-02: every viewer sees where this came from, linking home...
  const makeYourOwn = pc.getByRole("link", { name: "Shared with ezdeck · make your own" });
  await expect(makeYourOwn).toHaveAttribute("href", "/");

  // 1 opens the first file; arrows move through the PDF's pages and stop at its ends: one press
  // too many mid-talk must not open another file.
  await pc.keyboard.press("1");
  await expect(pc).toHaveURL(new RegExp(`/${username}/cse327/1$`));
  await expect(pc.getByRole("img", { name: "Page 1 of 2" })).toBeVisible({ timeout: 20_000 });
  // ...but never on the projector.
  await expect(makeYourOwn).toHaveCount(0);
  // Q (or the header button) puts the QR full screen; while it's up, arrows don't move the slides.
  await pc.keyboard.press("q");
  const dialog = pc.getByRole("dialog", { name: "QR code for this folder" });
  await expect(dialog).toBeVisible();
  expect(await scanQr(pc.getByTestId("present-qr"))).toBe(folderLink);
  await pc.keyboard.press("ArrowRight");
  await pc.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(pc).toHaveURL(new RegExp(`/${username}/cse327/1$`));
  await expect(pc.getByRole("img", { name: "Page 1 of 2" })).toBeVisible();
  await pc.keyboard.press("ArrowLeft");
  await expect(pc.getByRole("img", { name: "Page 1 of 2" })).toBeVisible();
  await pc.keyboard.press("ArrowRight");
  await expect(pc.getByRole("img", { name: "Page 2 of 2" })).toBeVisible();
  await pc.keyboard.press("ArrowRight");
  await pc.waitForTimeout(300);
  await expect(pc).toHaveURL(new RegExp(`/${username}/cse327/1$`));
  await expect(pc.getByRole("img", { name: "Page 2 of 2" })).toBeVisible();
  // Switching files: the › button beside "File 1 of 2" (there's no ‹ on the first file).
  await expect(pc.getByRole("link", { name: "Previous file" })).toHaveCount(0);
  await pc.getByRole("link", { name: "Next file" }).click();
  await expect(pc).toHaveURL(new RegExp(`/${username}/cse327/2$`));
  await expect(pc.getByRole("link", { name: "Previous file" })).toBeVisible();
  // Word and PowerPoint open in Microsoft's viewer (ADR 0004). Microsoft gets a short-lived link on
  // our domain (no `token` parameter, which it rejects) that redirects to a signed Storage URL.
  // Microsoft can't reach a local Supabase, so the test follows the chain instead of the rendering.
  const viewer = pc.locator('iframe[src^="https://view.officeapps.live.com/op/embed.aspx?src="]');
  await expect(viewer).toBeAttached();
  // Arrow keys only reach Microsoft's slides after a click inside them, so the deck is dimmed
  // behind a START button until then (the click really lands on Microsoft's status bar, lined up
  // under the button). Locally Microsoft can't load the file, so START stays at "Loading…"; the
  // START click itself is checked against the real viewer by hand (see office-deck.tsx).
  await expect(pc.getByText("Loading…")).toBeVisible();
  // Arrows pressed before START must not jump to another file...
  await pc.keyboard.press("ArrowRight");
  await expect(pc).toHaveURL(new RegExp(`/${username}/cse327/2$`));
  // ...and a click on the slide (PowerPoint's "next") is caught. (Clicks by position: the shield
  // over the frame is the point, so no actionability wait.)
  const box = (await viewer.boundingBox())!;
  await pc.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
  await expect(pc.getByText("Loading…")).toBeVisible();
  const link = new URL(new URL((await viewer.getAttribute("src"))!).searchParams.get("src")!);
  expect(link.pathname).toMatch(new RegExp(`^/${username}/cse327/files/[^/]+/Slides\\.pptx$`));
  expect(link.searchParams.has("token")).toBe(false);
  const hop = await pc.request.get(link.pathname + link.search, { maxRedirects: 0 });
  expect(hop.status()).toBe(307);
  expect(hop.headers().location).toMatch(/\/storage\/v1\/object\/sign\/files\/.+token=/);
  // Tampering with the signature gets nothing.
  const forged = await pc.request.get(
    `${link.pathname}?exp=${link.searchParams.get("exp")}&sig=forged`,
    { maxRedirects: 0 },
  );
  expect(forged.status()).toBe(404);

  // Full screen is an icon button, and back again.
  await pc.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(() => pc.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await pc.getByRole("button", { name: "Exit full screen" }).click();
  await expect.poll(() => pc.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  await pc.getByRole("link", { name: "← cse327" }).click();
  await expect(pc).toHaveURL(new RegExp(`/${username}/cse327$`));
  await pc.context().close();
});

test("anyone can download a file; the link is signed and short-lived", async ({
  page,
  browser,
}) => {
  const { username } = await folderWithFiles(page, "share");
  const pc = await visitor(browser);
  await pc.goto(`/${username}/share`);

  const [download] = await Promise.all([
    pc.waitForEvent("download"),
    pc.getByRole("link", { name: "Download Slides.pptx" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Slides.pptx");

  const href = await pc.getByRole("link", { name: "Download Deck.pdf" }).getAttribute("href");
  const res = await pc.request.get(href!, { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers().location).toMatch(/\/storage\/v1\/object\/sign\/files\/.+token=/);
  await pc.context().close();
});

test("missing and expired folders show the right page, and their files stay private", async ({
  page,
  browser,
}) => {
  const { username } = await folderWithFiles(page, "old-notes");
  const pc = await visitor(browser);

  await pc.goto(`/${username}/does-not-exist`);
  await expect(pc.getByRole("heading", { name: "Nothing at this link." })).toBeVisible();

  await pc.goto(`/${username}/old-notes`);
  const fileHref = await pc.getByRole("link", { name: "Download Deck.pdf" }).getAttribute("href");

  // Expire the folder (as if 30 days passed).
  const db = admin();
  const { data: profile } = await db
    .from("profiles")
    .select("id")
    .eq("username", username)
    .single();
  await db
    .from("folders")
    .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
    .eq("owner_id", profile!.id)
    .eq("slug", "old-notes");

  await pc.goto(`/${username}/old-notes`);
  await expect(pc.getByRole("heading", { name: "This link has expired." })).toBeVisible();
  await expect(pc.getByRole("list", { name: "Files" })).toHaveCount(0);
  expect((await pc.request.get(fileHref!, { maxRedirects: 0 })).status()).toBe(404);
  await pc.goto(`/${username}/old-notes/1`);
  await expect(pc.getByRole("heading", { name: "This link has expired." })).toBeVisible();
  await pc.context().close();
});

test("the owner's order is the order everyone sees", async ({ page, browser }) => {
  const { username } = await folderWithFiles(page, "ordered");
  await page.getByRole("button", { name: "Move Slides.pptx up" }).click();
  const ownerRows = page.getByRole("list", { name: "Files" }).getByRole("listitem");
  await expect(ownerRows.nth(0)).toContainText("Slides.pptx");

  const pc = await visitor(browser);
  await expect(async () => {
    await pc.goto(`/${username}/ordered`);
    const rows = pc.getByRole("list", { name: "Files" }).getByRole("listitem");
    await expect(rows.nth(0)).toContainText("Slides.pptx", { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await pc.keyboard.press("1");
  await expect(pc.getByText("Slides.pptx").first()).toBeVisible();
  await pc.context().close();
});
