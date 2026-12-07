import { defineConfig, devices } from "@playwright/test"
import { REUSE, TURN_SECONDS } from "./env"

const web = "http://localhost:5173"

export default defineConfig({
	testDir: ".",
	testMatch: "*.e2e.ts",
	// One stack serves every test, and each test signs in its own players, so a single worker is enough.
	workers: 1,
	timeout: 90_000,
	expect: { timeout: 15_000 },
	reporter: "list",
	// The browser's language is pinned, so the English selectors hold on a machine set to Indonesian.
	use: { baseURL: web, trace: "retain-on-failure", ...devices["Desktop Chrome"], locale: "en-US" },
	webServer: {
		command: "bun run dev",
		cwd: "..",
		// `/api/me` goes through Vite to the Worker and answers 401 for a signed-out client, so it is up when both are.
		url: `${web}/api/me`,
		timeout: 180_000,
		// A stack already running has its own TURN_SECONDS, so the timeout test cannot tell what it waits for.
		// Only `E2E_REUSE=true` takes it, together with a matching TURN_SECONDS.
		reuseExistingServer: REUSE,
		stdout: "pipe",
		env: {
			DEV_AUTH: "true",
			APP_ORIGIN: web,
			SESSION_COOKIE_SECURE: "false",
			TURN_SECONDS: String(TURN_SECONDS),
			RECONNECT_SECONDS: "60",
		},
	},
})
