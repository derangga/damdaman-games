import { expect, test } from "@playwright/test"
import { joinQueue, signIn } from "./helpers"

// Issue #101: the opponent is matched and never opens the match, so the Room cancels it and this player queues again.
test("a player whose opponent never joins is back in the queue", async ({ browser }) => {
	const here = await signIn(browser, "alice")
	const away = await signIn(browser, "budi")
	await away.page.routeWebSocket(/\/ws\/room\?/, () => {})
	await joinQueue(here.page)
	await joinQueue(away.page)
	await expect(here.page.getByText(`Waiting for ${away.name}`)).toBeVisible()
	await expect(here.page.getByText(/They have \d+ seconds? left to join/)).toBeVisible()
	await expect(here.page).toHaveURL(/\/lobby$/, { timeout: 30_000 })
	await expect(here.page.getByText(`${away.name} did not join`)).toBeVisible()
	await expect(here.page.getByText("Looking for a player")).toBeVisible()
	await expect(away.page.getByText("You could not connect")).toBeVisible({ timeout: 30_000 })
	await here.page.getByRole("button", { name: "Cancel" }).click()
	await expect(here.page.getByRole("button", { name: /Pick rules/ })).toBeVisible()
	await expect(here.page.getByText(`${away.name} did not join`)).toHaveCount(0)
	// The browser's Forward reopens the cancelled match. It must not queue this player again.
	await here.page.goForward()
	await expect(here.page).toHaveURL(/\/match\?room=/)
	await expect(here.page.getByRole("button", { name: "Find a new match" })).toBeVisible()
})

test("a reload after a no-show lets the player choose, and queues nobody", async ({ browser }) => {
	const here = await signIn(browser, "alice")
	const away = await signIn(browser, "budi")
	await away.page.routeWebSocket(/\/ws\/room\?/, () => {})
	await joinQueue(here.page)
	await joinQueue(away.page)
	await expect(here.page.getByText(`Waiting for ${away.name}`)).toBeVisible()
	await here.page.reload()
	await expect(here.page.getByText(`${away.name} did not join`)).toBeVisible({ timeout: 30_000 })
	await here.page.reload()
	await expect(here.page.getByText(`${away.name} did not join`)).toBeVisible()
	await expect(here.page.getByRole("button", { name: "Find a new match" })).toBeVisible()
})
