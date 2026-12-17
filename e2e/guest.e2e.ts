import { initialState, legalTurns, presetRules } from "@damdaman/engine"
import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { tapPoints } from "./helpers"

const GUEST_KEY = "damdaman.guest"

const guestHeading = (page: Page) => page.getByRole("heading", { name: "Guest", exact: true })

const tab = (page: Page, name: string) => page.getByRole("link", { name, exact: true })

const expectGuestLobby = async (page: Page) => {
	await expect(page).toHaveURL(/\/lobby$/)
	await expect(guestHeading(page)).toBeVisible()
}

const tryAsGuest = async (page: Page) => {
	await page.goto("/")
	await page.getByRole("button", { name: "Try as guest" }).click()
	await expectGuestLobby(page)
}

const playerMovesFirst = () => {
	Math.random = () => 0
}

test("a guest plays the computer and comes back to the guest lobby, asking for no account data", async ({
	page,
}) => {
	const seen: Array<string> = []
	page.on("request", (request) => seen.push(new URL(request.url()).pathname))
	page.on("websocket", (socket) => seen.push(new URL(socket.url()).pathname))

	await tryAsGuest(page)
	await page.getByRole("button", { name: /Play vs computer/ }).click()
	await page.evaluate(playerMovesFirst)
	await page.getByRole("button", { name: "Easy", exact: true }).click()
	await expect(page).toHaveURL(/\/match\?vs=computer&level=easy$/)
	await expect(page.locator(".status")).toHaveText("You to move")
	await expect(page.locator(".moves")).toContainText("No moves yet.")
	const turn = legalTurns(initialState(presetRules("klasik", 16), "A"))[0]
	if (!turn) {
		throw new Error("The engine has no legal turn")
	}
	await tapPoints(page, "A", turn.path)
	await page.locator(".actions").getByRole("button", { name: /^Play/ }).click()
	await expect(page.locator(".moves")).toContainText(`${turn.path[0]} → ${turn.path.at(-1)}`)

	await page.goto("/")
	await expectGuestLobby(page)
	await expect(tab(page, "Settings").first()).toBeVisible()
	await expect(tab(page, "Friends")).toHaveCount(0)
	await expect(tab(page, "History")).toHaveCount(0)
	await page.waitForTimeout(1000)
	expect(seen.filter((path) => /^\/(api\/history|api\/friends|ws\/)/.test(path))).toEqual([])
})

test("a guest who opens /friends ends on the lobby", async ({ page }) => {
	await tryAsGuest(page)
	await page.goto("/friends")
	await expectGuestLobby(page)
})

test("a guest who turns back at the sign-in buttons is still a guest after a reload", async ({
	page,
}) => {
	await tryAsGuest(page)
	await page.getByRole("link", { name: "Sign in to play people online" }).click()
	await expect(page.getByRole("button", { name: "Continue as guest" })).toBeVisible()
	await expect(page).toHaveURL(/\/$/)
	await page.reload()
	await expectGuestLobby(page)
})

test("a guest who signs in gets the real lobby and is no longer a guest", async ({ page }) => {
	await tryAsGuest(page)
	const response = await page.context().request.post("/auth/dev", {
		data: { name: `guest-${Math.random().toString(36).slice(2, 7)}` },
		headers: { origin: new URL(page.url()).origin },
	})
	expect(response.ok()).toBe(true)
	await page.goto("/lobby")
	await expect(page.getByRole("button", { name: /Pick rules/ })).toBeEnabled()
	await expect(tab(page, "Friends").first()).toBeVisible()
	await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), GUEST_KEY)).toBeNull()
})
