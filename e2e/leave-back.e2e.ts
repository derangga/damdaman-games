import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { playTurn, playTutorial, resign, signIn, startMatch } from "./helpers"

// Issue #86: leaving a match or the tutorial must not leave it behind the lobby in the history, so Back never
// reopens a game the player left. Each test visits History first, so the entry before the lobby is one the test can name.

const NOT_A_GAME = /\/(match|tutorial)(\?|$)/

/** From the lobby: History, then back to the lobby by its tab, so Back from the lobby leads to History. */
const visitHistory = async (page: Page) => {
	await page.getByRole("link", { name: "History" }).first().click()
	await expect(page).toHaveURL(/\/history$/)
	await page.getByRole("link", { name: "Dam-daman" }).click()
	await expect(page).toHaveURL(/\/lobby$/)
}

const leaveMatchFromMenu = async (page: Page) => {
	await page.getByRole("button", { name: "Match menu" }).click()
	await page.getByRole("button", { name: "Leave match" }).click()
}

/** The player is on the lobby after leaving a game: Back shows `before`, and the game is not behind it. */
const expectBackTo = async (page: Page, before: RegExp) => {
	await expect(page).toHaveURL(/\/lobby$/)
	await page.goBack()
	await expect(page).toHaveURL(before)
	expect(page.url()).not.toMatch(NOT_A_GAME)
}

const openTutorial = async (page: Page) => {
	await page.getByRole("button", { name: "Start", exact: true }).click()
	await expect(page).toHaveURL(/\/tutorial$/)
}

test("Back after leaving a game against the computer does not reopen it", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await visitHistory(page)
	await page.getByRole("button", { name: /Play vs computer/ }).click()
	await page.getByRole("button", { name: "Easy", exact: true }).click()
	await expect(page).toHaveURL(/\/match\?vs=computer&level=easy$/)
	await leaveMatchFromMenu(page)
	await expectBackTo(page, /\/history$/)
})

test("Back after leaving the tutorial by its Leave link does not reopen it", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	await visitHistory(page)
	await openTutorial(page)
	await page.getByRole("link", { name: /Leave/ }).click()
	await expectBackTo(page, /\/history$/)
})

test("Back after skipping the tutorial does not reopen it", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await visitHistory(page)
	await openTutorial(page)
	await page.getByRole("button", { name: "Skip tutorial" }).click()
	await expectBackTo(page, /\/history$/)
})

test("Back after the tutorial's Back to lobby does not reopen it", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await visitHistory(page)
	await openTutorial(page)
	await playTutorial(page)
	await page.getByRole("button", { name: "Back to lobby" }).click()
	await expectBackTo(page, /\/history$/)
})

test("Back after the tutorial's computer game does not reopen the tutorial or the match", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	await visitHistory(page)
	await openTutorial(page)
	await playTutorial(page)
	await page.getByRole("button", { name: "Play vs computer" }).click()
	await page.getByRole("button", { name: "Medium", exact: true }).click()
	await expect(page).toHaveURL(/\/match\?vs=computer&level=medium$/)
	await leaveMatchFromMenu(page)
	await expectBackTo(page, /\/history$/)
})

test("Back after the tutorial's Quick match does not reopen the tutorial", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await visitHistory(page)
	await openTutorial(page)
	await playTutorial(page)
	await page.getByRole("button", { name: "Quick match" }).click()
	await expect(page).toHaveURL(/\/setup$/)
	await page.goBack()
	await expectBackTo(page, /\/history$/)
})

test("a match opened cold leaves by replacing its entry with the lobby", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await visitHistory(page)
	// A typed address: the entry before it is the lobby, but the app did not put the player there.
	await page.goto("/match?vs=computer")
	await expect(page).toHaveURL(/\/match\?vs=computer$/)
	const length = await page.evaluate(() => window.history.length)
	await leaveMatchFromMenu(page)
	await expect(page).toHaveURL(/\/lobby$/)
	expect(await page.evaluate(() => window.history.length)).toBe(length)
	// The replaced entry is the one the player stands on, so Back is the lobby they came from.
	await page.goBack()
	await expect(page).toHaveURL(/\/lobby$/)
	await page.goBack()
	await expect(page).toHaveURL(/\/history$/)
})

test("a match link that is not a room has a Leave link that replaces its entry with the lobby", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	await page.goto("/match?room=nope")
	const length = await page.evaluate(() => window.history.length)
	await page.getByRole("link", { name: /Leave/ }).click()
	await expect(page).toHaveURL(/\/lobby$/)
	expect(await page.evaluate(() => window.history.length)).toBe(length)
	await page.goBack()
	await expect(page).toHaveURL(/\/lobby$/)
})

test("Back after an online match's Back to lobby does not reopen the closed room", async ({
	browser,
}) => {
	const signedIn = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	const { players } = await startMatch(signedIn)
	const [first, second] = players
	await resign(first)
	for (const { page } of players) {
		await page.getByRole("button", { name: "Back to lobby" }).click()
		await expect(page).toHaveURL(/\/lobby$/)
	}
	// Setup, where the queue began, is the screen before the match.
	await second.page.goBack()
	await expect(second.page).toHaveURL(/\/setup$/)
	expect(second.page.url()).not.toMatch(NOT_A_GAME)
})

test("Back after a rematch moved the room does not reopen either room", async ({ browser }) => {
	const signedIn = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	const { players, state } = await startMatch(signedIn)
	const [first, second] = players
	// A match with a move in it, so the Room offers a rematch.
	await playTurn(players, state)
	const oldUrl = first.page.url()
	await resign(first)
	for (const { page } of players) {
		// The Room sends the rematch window with a snapshot, which a reload fetches. Without it the button stays off.
		await page.reload()
		await page.getByRole("button", { name: "Rematch" }).click()
	}
	for (const { page } of players) {
		await expect(page).not.toHaveURL(oldUrl)
		await expect(page).toHaveURL(/\/match\?room=rm_/)
		await expect(page.locator(".rules-hint")).toBeVisible()
	}
	await resign(second)
	for (const { page } of players) {
		await page.getByRole("button", { name: "Back to lobby" }).click()
		await expect(page).toHaveURL(/\/lobby$/)
	}
	await first.page.goBack()
	await expect(first.page).toHaveURL(/\/setup$/)
	expect(first.page.url()).not.toMatch(NOT_A_GAME)
})
