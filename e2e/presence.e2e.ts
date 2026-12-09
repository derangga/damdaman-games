import { expect, test } from "@playwright/test"
import { signInFriends } from "./helpers"

test("a friend shows online while their lobby is open, and offline within one poll after the page closes", async ({
	browser,
}) => {
	const { alice, budi } = await signInFriends(browser)

	// The lobby panel lists Budi as online.
	await alice.page.goto("/lobby")
	const panel = alice.page.getByRole("region", { name: "Friends online" })
	await expect(panel.getByText(budi.name)).toBeVisible()
	await expect(panel.getByText("Online", { exact: true })).toBeVisible()

	// So does his row on the Friends tab, and the sheet has no Busy while he is idle.
	await alice.page.getByRole("link", { name: "See all friends" }).click()
	const row = alice.page
		.getByRole("region", { name: "Your friends" })
		.getByRole("button", { name: `Open the profile of ${budi.name}` })
	await expect(row).toContainText("Online")
	await row.click()
	const sheet = alice.page.getByRole("dialog", { name: budi.name })
	await expect(sheet.getByText("Online", { exact: true })).toBeVisible()
	await expect(sheet.getByText("Busy", { exact: true })).toHaveCount(0)
	await alice.page.keyboard.press("Escape")
	await expect(sheet).toBeHidden()

	// Budi closes his page. Alice's next poll (every 20 seconds, so 25 with a margin) shows him offline, with no reload.
	await budi.page.context().close()
	await expect(row).toContainText("Offline", { timeout: 25_000 })
})
