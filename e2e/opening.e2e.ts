import { expect, test } from "@playwright/test"
import { joinQueue, openingOver, seatPlayers, signIn } from "./helpers"

// Issue #104: the scene plays once, when the match is found.
test("both players see the opening scene, then the board, and a reload skips it", async ({
	browser,
}) => {
	const players = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	for (const { page } of players) {
		await joinQueue(page)
	}
	await Promise.all(players.map(({ page }) => expect(page.locator(".opening")).toBeVisible()))
	await seatPlayers(players)

	const [{ page }] = players
	await page.reload()
	await expect(page.locator(".rules-hint")).toBeVisible()
	// Read once: a check that retries would also pass after a scene that played again.
	expect(await page.locator(".opening").count()).toBe(0)
})

test("a game against the computer opens with the scene", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await page.getByRole("button", { name: /Play vs computer/ }).click()
	await page.getByRole("button", { name: "Hard", exact: true }).click()
	await expect(page.locator(".opening")).toContainText("Hard computer")
	await openingOver(page)
	await expect(page.getByRole("img", { name: "Dam-daman board" })).toBeVisible()
})
