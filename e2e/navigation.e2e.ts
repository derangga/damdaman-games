import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { signIn } from "./helpers"

const lobby = (page: Page) => page.getByRole("button", { name: /Pick rules/ })

test("a signed-in player who clicks Dam-daman in the top nav sees the lobby", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	await page.getByRole("link", { name: "Settings" }).first().click()
	await expect(page).toHaveURL(/\/settings$/)
	await page.getByRole("link", { name: "Dam-daman" }).click()
	await expect(page).toHaveURL(/\/lobby$/)
	await expect(lobby(page)).toBeVisible()
})

test("a signed-in player who leaves a local match sees the lobby", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	// `/match` with no room is the one-screen game.
	await page.goto("/match")
	await page.getByRole("button", { name: "Match menu" }).click()
	await page.getByRole("button", { name: "Leave match" }).click()
	await expect(page).toHaveURL(/\/lobby$/)
	await expect(lobby(page)).toBeVisible()
})
