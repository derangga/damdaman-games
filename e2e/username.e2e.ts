import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

/** What the Worker makes of a dev name: lowercase, with everything outside a-z, 0-9 and _ dropped. */
const usernameOf = (name: string) => name.toLowerCase().replaceAll(/[^a-z0-9_]/g, "")

const freshName = () => `e_${Math.random().toString(36).slice(2, 10)}`

test("a dev sign-in has a username from its name, and Settings changes it", async ({ browser }) => {
	const { name, page } = await signIn(browser, "alice")
	await page.goto("/settings/account")
	const field = page.getByLabel("Username")
	await expect(field).toHaveValue(usernameOf(name))
	await expect(page.getByText("Friends find you by this exact name.")).toBeVisible()

	// Nothing to save yet, and a typed capital becomes lowercase.
	const save = page.getByRole("button", { name: "Save", exact: true })
	await expect(save).toBeDisabled()
	const next = freshName()
	await field.fill(next.toUpperCase())
	await expect(field).toHaveValue(next)
	await save.click()
	await expect(page.getByText("Saved", { exact: true })).toBeVisible()
	await expect(save).toBeDisabled()

	// The server kept it.
	await page.reload()
	await expect(page.getByLabel("Username")).toHaveValue(next)

	// Back on a screen opened cold goes up to Settings, which shows the new name on the player's card.
	await page.getByRole("link", { name: "Back" }).click()
	await expect(page).toHaveURL(/\/settings$/)
	await expect(page.getByRole("link", { name: `@${next}` })).toBeVisible()
})

test("a name that is too short shows the format error, and a name another player holds shows the server's answer", async ({
	browser,
}) => {
	const first = await signIn(browser, "carol")
	const second = await signIn(browser, "dewi")
	const taken = freshName()
	await first.page.goto("/settings/account")
	await first.page.getByLabel("Username").fill(taken)
	await first.page.getByRole("button", { name: "Save", exact: true }).click()
	await expect(first.page.getByText("Saved", { exact: true })).toBeVisible()

	await second.page.goto("/settings/account")
	const field = second.page.getByLabel("Username")
	await field.fill("a!")
	await field.blur()
	await expect(second.page.getByText("Use 3 to 20 letters, numbers or underscores.")).toBeVisible()
	await expect(second.page.getByRole("button", { name: "Save", exact: true })).toBeDisabled()

	await field.fill(taken)
	await second.page.getByRole("button", { name: "Save", exact: true }).click()
	await expect(
		second.page.getByText("Someone already has this username. Try another."),
	).toBeVisible()
	await expect(field).toHaveAttribute("aria-invalid", "true")
	// Editing clears the answer.
	await field.fill(freshName())
	await expect(second.page.getByText("Someone already has this username.")).toHaveCount(0)
})
