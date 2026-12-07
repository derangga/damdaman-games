import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

test("signed out, the landing link opens the rules and Back returns to the landing page", async ({
	page,
}) => {
	await page.goto("/")
	await page.getByRole("link", { name: "Rules of the game" }).click()
	await expect(page).toHaveURL(/\/rules$/)
	await expect(page.getByRole("heading", { name: "Rules", level: 1 })).toBeVisible()
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/$/)
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
})

test("signed out, Back on a rules page opened cold goes to the landing page", async ({ page }) => {
	await page.goto("/rules")
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/$/)
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
})

test("signed in, Setup and Settings link to the rules and Back returns to where the player was", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	await page.getByRole("button", { name: /Pick rules/ }).click()
	await expect(page).toHaveURL(/\/setup$/)
	// A changed choice survives the round trip.
	await page.getByRole("radio", { name: /10 stones/ }).check()
	await page.getByRole("radio", { name: /Raja terbang/ }).check()
	await page.getByRole("link", { name: "Rules of the game" }).click()
	await expect(page).toHaveURL(/\/rules$/)
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/setup$/)
	await expect(page.getByRole("radio", { name: /10 stones/ })).toBeChecked()
	await expect(page.getByRole("radio", { name: /Raja terbang/ })).toBeChecked()

	await page.getByRole("link", { name: "Settings" }).first().click()
	await expect(page).toHaveURL(/\/settings$/)
	await page.getByRole("link", { name: "Rules of the game" }).click()
	await expect(page).toHaveURL(/\/rules$/)
	await expect(page.getByRole("heading", { name: "Rules", level: 1 })).toBeVisible()
	// The link sits at the bottom of Settings, but the rules page opens at its top.
	expect(await page.evaluate(() => window.scrollY)).toBe(0)
	// The toggle reloads the page. Back still leads to the screen before it.
	await page.getByRole("radio", { name: "Bahasa Indonesia" }).check()
	await expect(page.getByRole("heading", { name: "Aturan", level: 1 })).toBeVisible()
	await page.getByRole("link", { name: "Kembali" }).click()
	await expect(page).toHaveURL(/\/settings$/)
})

test("signed in, Back on a rules page opened cold goes to the lobby", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await page.goto("/rules")
	await expect(page.getByRole("heading", { name: "Rules", level: 1 })).toBeVisible()
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/lobby$/)
})
