import { expect, test, type Browser, type Page } from "@playwright/test";
import { makePdf } from "./fixtures";
import { newUserWithProfile } from "./helpers";

async function ownerWithFolder(page: Page, slug: string) {
  const owner = await newUserWithProfile(page);
  await page.goto("/dashboard/new");
  await page.getByLabel("FOLDER NAME").fill(slug);
  await page.getByRole("button", { name: "Create folder" }).click();
  await expect(page).toHaveURL(new RegExp(`/dashboard/${slug}$`));
  await page
    .getByLabel("Choose files to upload")
    .setInputFiles({ name: "Deck.pdf", mimeType: "application/pdf", buffer: makePdf(1) });
  await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(1, {
    timeout: 30_000,
  });
  return owner;
}

async function setPin(page: Page, pin: string) {
  await page.getByRole("button", { name: /^(Set a PIN|Change PIN)$/ }).click();
  await page.getByRole("group", { name: "New PIN" }).getByLabel("PIN digit 1").focus();
  await page.keyboard.type(pin);
  await expect(page.getByRole("status")).toContainText("PIN saved");
}

/** Types a PIN; if it's refused, waits until the boxes are cleared and ready again. */
async function enterPin(pc: Page, pin: string) {
  const first = pc.getByRole("group", { name: "PIN" }).getByLabel("PIN digit 1");
  await first.focus();
  await pc.keyboard.type(pin);
  await expect(pc.getByText("Checking…")).toHaveCount(0);
}

/** The PIN gate's message (filtered: Next.js also renders an empty role="alert" announcer). */
function pinMessage(pc: Page, text: string) {
  return pc.getByRole("alert").filter({ hasText: text });
}

async function visitor(browser: Browser) {
  return (await browser.newContext()).newPage();
}

test("a PIN locks the folder until the visitor types it; changing it locks them out again", async ({
  page,
  browser,
}) => {
  const { username } = await ownerWithFolder(page, "exam");
  await setPin(page, "4821");
  await expect(page.getByText(/· PIN on/)).toBeVisible();

  const pc = await visitor(browser);
  await pc.goto(`/${username}/exam`);
  await expect(pc.getByText("Enter the PIN")).toBeVisible();
  await expect(pc.getByRole("list", { name: "Files" })).toHaveCount(0);
  await expect(pc.getByText("Shared with ezdeck · make your own")).toHaveCount(0);
  // Digits show as dots: the room can see the projector.
  for (let i = 1; i <= 4; i++) {
    await expect(pc.getByLabel(`PIN digit ${i}`)).toHaveAttribute("type", "password");
  }
  await pc.goto(`/${username}/exam/1`);
  await expect(pc.getByText("Enter the PIN")).toBeVisible();

  // Wrong, then right: opens on the 4th digit, no button.
  await pc.goto(`/${username}/exam`);
  await enterPin(pc, "1111");
  await expect(pinMessage(pc, "Wrong PIN. Try again.")).toBeVisible();
  // The boxes clear and the first one is ready for typing again, with no click needed.
  await expect(pc.getByRole("group", { name: "PIN" }).getByLabel("PIN digit 1")).toBeFocused();
  await enterPin(pc, "4821");
  await expect(pc.getByRole("list", { name: "Files" })).toContainText("Deck.pdf");
  await pc.keyboard.press("1");
  await expect(pc.getByRole("img", { name: "Page 1 of 1" })).toBeVisible({ timeout: 20_000 });

  // A different computer still needs the PIN.
  const other = await visitor(browser);
  await other.goto(`/${username}/exam`);
  await expect(other.getByText("Enter the PIN")).toBeVisible();

  // Changing the PIN logs out everyone who unlocked it before.
  await setPin(page, "0000");
  await pc.goto(`/${username}/exam`);
  await expect(pc.getByText("Enter the PIN")).toBeVisible();

  // Removing it opens the folder to anyone with the link.
  await page.getByRole("button", { name: "Remove PIN" }).click();
  await expect(page.getByRole("status")).toHaveText("PIN removed.");
  await other.goto(`/${username}/exam`);
  await expect(other.getByRole("list", { name: "Files" })).toContainText("Deck.pdf");

  await pc.context().close();
  await other.context().close();
});

test("five wrong PINs in a minute pause that visitor", async ({ page, browser }) => {
  const { username } = await ownerWithFolder(page, "guarded");
  await setPin(page, "4821");

  const pc = await visitor(browser);
  await pc.goto(`/${username}/guarded`);
  for (let i = 0; i < 5; i++) {
    await enterPin(pc, "1111");
    await expect(pinMessage(pc, "Wrong PIN. Try again.")).toBeVisible();
  }
  await enterPin(pc, "4821");
  await expect(pinMessage(pc, "Too many tries. Wait a minute, then try again.")).toBeVisible();
  await expect(pc.getByRole("list", { name: "Files" })).toHaveCount(0);
  await pc.context().close();
});

test("keep for: the owner picks how long a folder lives", async ({ page, browser }) => {
  const { username } = await ownerWithFolder(page, "short");
  const keepFor = page.getByRole("radiogroup", { name: "Keep for" });
  await expect(keepFor.getByRole("radio", { name: "30 days" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await keepFor.getByRole("radio", { name: "Semester" }).click();
  await expect(page.getByText(/120 days left/)).toBeVisible();
  await keepFor.getByRole("radio", { name: "7 days" }).click();
  await expect(page.getByText(/7 days left/)).toBeVisible();

  const pc = await visitor(browser);
  await pc.goto(`/${username}/short`);
  await expect(pc.getByText("This link: 7 days left.")).toBeVisible();
  await pc.context().close();
});
