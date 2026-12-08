import { expect, test } from "@playwright/test"
import { BANK_SECONDS } from "./env"
import { playTurn, seatPlayers, signIn, startMatch, joinQueue } from "./helpers"

// Issue #62: after a match that ends on a timeout, two players who queue again are matched and the seat to move
// can play. The first match's room closes through `User.release`, which retries every 10 s, so the second queue
// may meet a player who is still in the old room.
test("players matched again after a timeout win can play", async ({ browser }) => {
	const signedIn = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	const { players, state } = await startMatch(signedIn)
	// The first player moves. The second does nothing until its bank runs out. The still-there check comes first, and
	// its answer time is longer than the bank, so the loss is a timeout.
	await playTurn(players, state)
	const loser = players.find((p) => p.seat !== state.turn)
	const winner = players.find((p) => p.seat === state.turn)
	if (!loser || !winner) {
		throw new Error("Both seats should be taken")
	}
	const over = { timeout: (BANK_SECONDS + 15) * 1000 }
	await expect(winner.page.getByRole("heading", { name: "You win!" })).toBeVisible(over)
	await expect(loser.page.getByText(`${loser.name} ran out of time.`)).toBeVisible()

	// Both leave the result screen and queue again.
	for (const { page } of players) {
		await page.getByRole("button", { name: "Back to lobby" }).click()
		await expect(page).toHaveURL(/\/lobby$/)
	}
	for (const { page } of players) {
		await joinQueue(page)
	}
	const again = await seatPlayers(signedIn)
	await playTurn(again.players, again.state)
})
