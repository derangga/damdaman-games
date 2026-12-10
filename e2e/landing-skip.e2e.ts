import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

const HINT_KEY = "damdaman.signedIn"

test("signed in, opening / shows the lobby without the landing page ever drawing", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	// The lobby's `GET /api/me` marks the hint once it answers.
	await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), HINT_KEY)).toBe("1")
	// Checking only the end URL would pass before the change too: the old flow drew landing, then moved on.
	await page.addInitScript(() => {
		new MutationObserver(() => {
			if (document.querySelector(".landing")) {
				Object.assign(window, { landingDrawn: true })
			}
		}).observe(document, { childList: true, subtree: true })
	})
	await page.goto("/")
	await expect(page).toHaveURL(/\/lobby$/)
	await expect(page.getByRole("link", { name: "Settings" }).first()).toBeVisible()
	expect(await page.evaluate(() => "landingDrawn" in window)).toBe(false)
})

test("a hint with no session shows the lobby briefly, then the landing page, and drops the hint", async ({
	page,
}) => {
	await page.addInitScript((key) => localStorage.setItem(key, "1"), HINT_KEY)
	await page.goto("/")
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
	await expect(page).toHaveURL(/\/$/)
	expect(await page.evaluate((key) => localStorage.getItem(key), HINT_KEY)).toBeNull()
})
