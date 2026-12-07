import { expect, test } from "@playwright/test"
import { playTurn, resign, signIn, startMatch } from "./helpers"

const twoPlayers = async (browser: Parameters<typeof signIn>[0]) =>
	Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])

test("two players play a match to a win", async ({ browser }) => {
	const { players, state: start } = await startMatch(await twoPlayers(browser))
	// A step, a capture and a recapture, then the player to move resigns.
	let state = start
	for (let ply = 0; ply < 3; ply++) {
		state = await playTurn(players, state)
	}
	const loser = players.find((p) => p.seat === state.turn)
	const winner = players.find((p) => p.seat !== state.turn)
	if (!loser || !winner) {
		throw new Error("Both seats should be taken")
	}
	await resign(loser)
	await expect(winner.page.getByRole("heading", { name: "You win!" })).toBeVisible()
	await expect(winner.page.getByText(`${loser.name} resigned.`)).toBeVisible()
	await expect(loser.page.getByRole("heading", { name: `${winner.name} wins` })).toBeVisible()
	await expect(loser.page.getByText("3 moves")).toBeVisible()
})

test("a player who closes the match page and comes back finds the same board", async ({
	browser,
}) => {
	const { players, state: start } = await startMatch(await twoPlayers(browser))
	let state = start
	for (let ply = 0; ply < 2; ply++) {
		state = await playTurn(players, state)
	}
	// Close the page of the player who waits, as a dropped tab, and open the match again in the same context.
	const away = players.find((p) => p.seat !== state.turn)
	if (!away) {
		throw new Error("Both seats should be taken")
	}
	const url = away.page.url()
	const context = away.page.context()
	await away.page.close()
	away.page = await context.newPage()
	await away.page.goto(url)
	// The Room sends the board again. The next turn is played from the reopened page, then the match ends.
	const other = players.find((p) => p !== away)
	if (!other) {
		throw new Error("Both seats should be taken")
	}
	await expect(away.page.locator(".status")).toHaveText(
		`${players.find((p) => p.seat === state.turn)?.name} to move`,
	)
	state = await playTurn(players, state)
	state = await playTurn(players, state)
	await resign(players.find((p) => p.seat === state.turn) ?? other)
	await expect(away.page.getByRole("button", { name: "Back to lobby" })).toBeVisible()
})
