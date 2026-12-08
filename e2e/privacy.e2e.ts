import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

test("signed out, the landing link opens the privacy policy and Back returns to the landing page", async ({
	page,
}) => {
	await page.goto("/")
	await page.locator(".landing-links").getByRole("link", { name: "Privacy policy" }).click()
	await expect(page).toHaveURL(/\/privacy$/)
	await expect(page.getByRole("heading", { name: "Privacy policy", level: 1 })).toBeVisible()
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/$/)
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
})

test("signed out, the consent line under the sign-in buttons links to the privacy policy", async ({
	page,
}) => {
	await page.goto("/")
	const consent = page.locator(".landing-consent")
	await expect(consent).toHaveText("By continuing, you accept the Privacy policy.")
	await consent.getByRole("link", { name: "Privacy policy" }).click()
	await expect(page).toHaveURL(/\/privacy$/)
	await expect(page.getByRole("heading", { name: "Privacy policy", level: 1 })).toBeVisible()
})

test("signed out, Back on a privacy page opened cold goes to the landing page", async ({
	page,
}) => {
	await page.goto("/privacy")
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/$/)
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
})

test("the page names the contact address as a mailto link and shows its date", async ({ page }) => {
	await page.goto("/privacy")
	await expect(page.getByRole("link", { name: "contact@rangga.site" })).toHaveAttribute(
		"href",
		"mailto:contact@rangga.site",
	)
	await expect(page.getByText(/^Last updated /)).toBeVisible()
	// The Delete account button lives in Settings, so this page has no button.
	await expect(page.getByRole("button")).toHaveCount(0)
})

test("signed in, Settings links to the privacy policy and Back returns to Settings", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	await page.getByRole("link", { name: "Settings" }).first().click()
	await expect(page).toHaveURL(/\/settings$/)
	await page.getByRole("link", { name: "Privacy policy" }).click()
	await expect(page).toHaveURL(/\/privacy$/)
	await expect(page.getByRole("heading", { name: "Privacy policy", level: 1 })).toBeVisible()
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/settings$/)
})

test("signed in, Back on a privacy page opened cold goes to the lobby", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	await page.goto("/privacy")
	await expect(page.getByRole("heading", { name: "Privacy policy", level: 1 })).toBeVisible()
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/lobby$/)
})
