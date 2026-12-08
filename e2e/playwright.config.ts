import { defineConfig, devices } from "@playwright/test"
import {
	AFK_ANSWER_SECONDS,
	AFK_CHECK_SECONDS,
	BANK_SECONDS,
	INCREMENT_SECONDS,
	REUSE,
} from "./env"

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
		// A stack already running has its own clock, so the timeout test cannot tell what it waits for.
		// Only `E2E_REUSE=true` takes it, together with matching clock values.
		reuseExistingServer: REUSE,
		stdout: "pipe",
		env: {
			DEV_AUTH: "true",
			APP_ORIGIN: web,
			SESSION_COOKIE_SECURE: "false",
			BANK_SECONDS: String(BANK_SECONDS),
			INCREMENT_SECONDS: String(INCREMENT_SECONDS),
			AFK_CHECK_SECONDS: String(AFK_CHECK_SECONDS),
			AFK_ANSWER_SECONDS: String(AFK_ANSWER_SECONDS),
			RECONNECT_SECONDS: "60",
		},
	},
})
