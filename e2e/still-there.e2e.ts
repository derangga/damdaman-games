import { expect, test } from "@playwright/test"
import { AFK_CHECK_SECONDS } from "./env"
import { playTurn, signIn, startMatch } from "./helpers"

// The player to move who does nothing is asked whether they are still there. The other player sees the Room wait.
// An answer clears both, and the player to move can still play.
test("the player to move answers the still-there check and plays on", async ({ browser }) => {
	const signedIn = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	const { players, state } = await startMatch(signedIn)
	const mover = players.find((p) => p.seat === state.turn)
	const other = players.find((p) => p.seat !== state.turn)
	if (!mover || !other) {
		throw new Error("Both seats should be taken")
	}
	const asked = { timeout: (AFK_CHECK_SECONDS + 10) * 1000 }
	const prompt = mover.page.getByRole("alertdialog", { name: "Still there?" })
	await expect(prompt).toBeVisible(asked)
	const note = other.page.getByText(`Checking that ${mover.name} is still there.`)
	await expect(note).toBeVisible()

	await prompt.getByRole("button", { name: "I'm still here" }).click()
	await expect(prompt).toBeHidden()
	await expect(note).toBeHidden()
	await playTurn(players, state)
})
