import { defineConfig, devices } from "@playwright/test";

// Locally, tests read Supabase URLs and keys from .env.local; CI sets them in the workflow.
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local (CI): fine.
}

// Its own port: other local projects' test servers on :3100 would otherwise be reused by mistake.
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3117";

export default defineConfig({
  testDir: "./e2e",
  // *.live.spec.ts run against Microsoft's real viewer (npm run test:office), and deployed/ against
  // a real deployment (npm run test:deployed).
  testIgnore: ["**/*.live.spec.ts", "**/deployed/**"],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Against a deployed preview (E2E_BASE_URL set) there is no local server to start.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run build && npm run start -- -p 3117",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      },
});
