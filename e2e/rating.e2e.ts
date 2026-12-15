import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

test("a player rates from Settings, sees the thank-you, and the row is gone after a reload", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "rina")
	await page.goto("/settings")
	await page.getByRole("button", { name: "Rate us" }).click()

	const dialog = page.getByRole("dialog", { name: "How do you like Dam-daman?" })
	await expect(dialog).toBeVisible()
	const send = dialog.getByRole("button", { name: "Send rating" })
	await expect(send).toBeDisabled()

	await dialog.locator("label.rating-star", { hasText: "4 stars" }).click()
	await expect(dialog.getByText("I like it")).toBeVisible()
	await dialog.getByLabel("Tell us more (optional)").fill("Fun to play")
	await expect(send).toBeEnabled()
	await send.click()

	await expect(page.getByRole("heading", { name: "Thank you!" })).toBeVisible()
	await page.getByRole("button", { name: "Close", exact: true }).click()
	await expect(dialog).toBeHidden()
	await expect(page.getByRole("button", { name: "Rate us" })).toHaveCount(0)

	await page.reload()
	await expect(page.getByRole("link", { name: "Privacy policy" })).toBeVisible()
	await expect(page.getByRole("button", { name: "Rate us" })).toHaveCount(0)
})
