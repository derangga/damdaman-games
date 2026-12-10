import { expect, test } from "@playwright/test"
import { resign, signIn, startMatch } from "./helpers"

test("a player who deletes the account lands on the landing page, and the opponent sees Deleted player", async ({
	browser,
}) => {
	const { players } = await startMatch(
		await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")]),
	)
	const [gone, stays] = players
	if (!gone || !stays) {
		throw new Error("Both seats should be taken")
	}
	// Resign ends the match fast. The resigning player is the one who deletes next.
	await resign(gone)
	await expect(stays.page.getByRole("heading", { name: "You win!" })).toBeVisible()
	await gone.page.getByRole("button", { name: "Back to lobby" }).click()
	await expect(gone.page).toHaveURL(/\/lobby$/)

	await gone.page.getByRole("link", { name: "Settings" }).first().click()
	await expect(gone.page).toHaveURL(/\/settings$/)
	await gone.page.getByRole("link", { name: /^Account/ }).click()
	await expect(gone.page).toHaveURL(/\/settings\/account$/)
	const trigger = gone.page.getByRole("button", { name: "Delete account" })
	await trigger.click()
	const dialog = gone.page.getByRole("dialog")
	await expect(dialog.getByRole("heading", { name: "Delete your account?" })).toBeVisible()
	await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused()
	// Keeping the account closes the dialog and returns focus to the trigger.
	await dialog.getByRole("button", { name: "Cancel" }).click()
	await expect(dialog).toBeHidden()
	await expect(trigger).toBeFocused()
	await expect(gone.page).toHaveURL(/\/settings\/account$/)

	await trigger.click()
	await dialog.getByRole("button", { name: "Delete", exact: true }).click()
	await expect(gone.page).toHaveURL(/\/$/)
	await expect(gone.page.getByRole("alert")).toHaveText("Your account was deleted.")
	await expect(gone.page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
	// The notice shows once: a reload does not bring it back.
	await gone.page.reload()
	await expect(gone.page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
	await expect(gone.page.getByRole("alert")).toHaveCount(0)

	await stays.page.getByRole("button", { name: "Back to lobby" }).click()
	await stays.page.getByRole("link", { name: "History" }).first().click()
	await expect(stays.page.getByRole("heading", { name: "History", level: 1 })).toBeVisible()
	await expect(stays.page.getByRole("table").getByText("Deleted player")).toBeVisible()
	await expect(stays.page.getByText(gone.name)).toHaveCount(0)
})
