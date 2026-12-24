import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { openingOver, signIn } from "./helpers"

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

for (const level of ["easy", "medium", "hard"]) {
	test(`a game against the computer stays on the device, at the ${level} level`, async ({
		browser,
	}) => {
		const { page } = await signIn(browser, "alice")
		// The lobby holds its own socket from before the click: only what opens after it counts.
		const seen: Array<string> = []
		page.on("request", (request) => seen.push(new URL(request.url()).pathname))
		page.on("websocket", (socket) => seen.push(new URL(socket.url()).pathname))

		await page.getByRole("button", { name: /Play vs computer/ }).click()
		const name = level.charAt(0).toUpperCase() + level.slice(1)
		await page.getByRole("button", { name, exact: true }).click()
		await expect(page).toHaveURL(new RegExp(`/match\\?vs=computer&level=${level}$`))
		await expect(
			page.getByRole("region", { name: new RegExp(`^Computer, ${level}\\b`) }),
		).toBeVisible()
		// Long enough for the computer to move first, if it won the draw.
		await page.waitForTimeout(2000)
		// `/api/me` is left out: the app reads who is signed in, and nothing about the game is sent.
		const sent = seen.filter((path) => path.startsWith("/api/") || path.startsWith("/ws/"))
		expect(sent.filter((path) => path !== "/api/me")).toEqual([])

		await openingOver(page)
		await page.getByRole("button", { name: "Match menu" }).click()
		await page.getByRole("button", { name: "Leave match" }).click()
		await expect(page).toHaveURL(/\/lobby$/)
		await page.getByRole("link", { name: "History" }).first().click()
		await expect(page.getByText("No matches yet")).toBeVisible()
	})
}

test("the level comes from the address, and a missing or unknown one is easy", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	for (const [search, level] of [
		["?vs=computer&level=hard", "hard"],
		["?vs=computer", "easy"],
		["?vs=computer&level=impossible", "easy"],
	]) {
		await page.goto(`/match${search}`)
		await expect(
			page.getByRole("region", { name: new RegExp(`^Computer, ${level}\\b`) }),
		).toBeVisible()
	}
})
