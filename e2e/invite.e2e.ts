import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { openingOver, joinQueue, seatPlayers, signInFriends } from "./helpers"

/** The invite dialog of the receiver, named by the heading inside it. */
const dialogOf = (page: Page, from: string) =>
	page.getByRole("dialog", { name: `${from} invites you` })

/** Alice opens Budi's profile on the Friends tab, taps Invite to play, and sends the invite with the default setup. */
const invite = async (page: Page, friend: string) => {
	await page.goto("/friends")
	await page
		.getByRole("region", { name: "Your friends" })
		.getByRole("button", { name: `Open the profile of ${friend}` })
		.click()
	await page
		.getByRole("dialog", { name: friend })
		.getByRole("button", { name: "Invite to play" })
		.click()
	await expect(page).toHaveURL(/\/setup\?to=us_/)
	await expect(page.getByText(`Playing with ${friend}`)).toBeVisible()
	// The queue button is not offered in this mode.
	await expect(page.getByRole("button", { name: "Find a match" })).toHaveCount(0)
	await page.getByRole("button", { name: "Send invite" }).click()
	await expect(page).toHaveURL(/\/lobby$/)
	await expect(page.getByRole("region", { name: "Your invite" })).toContainText(
		`Waiting for ${friend}`,
	)
}

test("a friend is invited from the profile sheet, accepts in the dialog, and both land in the match", async ({
	browser,
}) => {
	const { alice, budi } = await signInFriends(browser)
	await invite(alice.page, budi.name)

	const dialog = dialogOf(budi.page, alice.name)
	await expect(dialog).toBeVisible()
	await expect(dialog).toContainText("Klasik, 16 stones")
	await dialog.getByRole("button", { name: "Accept" }).click()

	const { players } = await seatPlayers([alice, budi])
	expect(players.map((p) => p.name).sort()).toEqual([alice.name, budi.name].sort())
})

test("an invite accepted during a computer game opens the match in its place", async ({
	browser,
}) => {
	const { alice, budi } = await signInFriends(browser)
	await budi.page.getByRole("button", { name: /Play vs computer/ }).click()
	await budi.page.getByRole("button", { name: "Easy", exact: true }).click()
	await openingOver(budi.page)
	await invite(alice.page, budi.name)
	await dialogOf(budi.page, alice.name).getByRole("button", { name: "Accept" }).click()
	await expect(budi.page.locator(".opening")).toContainText(alice.name)
	await seatPlayers([alice, budi])
})

test("an invite nobody answers closes after 30 seconds, and both players can play again", async ({
	browser,
}) => {
	test.setTimeout(120_000)
	const { alice, budi } = await signInFriends(browser)
	await invite(alice.page, budi.name)
	const dialog = dialogOf(budi.page, alice.name)
	await expect(dialog).toBeVisible()

	// The server closes it at 30 seconds, so 40 is the margin.
	await expect(dialog).toBeHidden({ timeout: 40_000 })
	await expect(alice.page.getByRole("region", { name: "Your invite" })).toHaveCount(0)
	for (const { page } of [alice, budi]) {
		await page.getByRole("button", { name: "Dismiss" }).click()
	}

	// Both are idle again: each can queue, and the two are paired.
	await joinQueue(alice.page)
	await joinQueue(budi.page)
	await seatPlayers([alice, budi])
})

test("a friend who accepts and never joins can be invited again", async ({ browser }) => {
	const { alice, budi } = await signInFriends(browser)
	await budi.page.routeWebSocket(/\/ws\/room\?/, () => {})
	await invite(alice.page, budi.name)
	const dialog = dialogOf(budi.page, alice.name)
	await dialog.getByRole("button", { name: "Accept" }).click()
	await expect(alice.page.getByText(`${budi.name} did not join`)).toBeVisible({ timeout: 30_000 })
	await expect(alice.page.getByRole("button", { name: "Invite again" })).toBeVisible()
	await alice.page.getByRole("button", { name: "Invite again" }).click()
	await expect(alice.page.getByRole("region", { name: "Your invite" })).toContainText(
		`Waiting for ${budi.name}`,
	)
	await expect(dialog).toBeVisible()
})
