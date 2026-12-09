import { expect, test } from "@playwright/test"
import { playTurn, resign, signIn, startMatch } from "./helpers"

// The match end sends the rematch window with the result, so Rematch is on without a reload or reconnect.
test("Rematch is enabled on both result screens right after a resign, with no reload", async ({
	browser,
}) => {
	const signedIn = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	const { players, state } = await startMatch(signedIn)
	const [first] = players
	await playTurn(players, state)
	await resign(first)
	for (const { page } of players) {
		await expect(page.getByRole("button", { name: "Back to lobby" })).toBeVisible()
		await expect(page.getByRole("button", { name: "Rematch" })).toBeEnabled({ timeout: 5000 })
	}
})
