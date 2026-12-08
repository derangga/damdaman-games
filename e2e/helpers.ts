import { applyTurn, board, initialState, legalTurns, presetRules } from "@damdaman/engine"
import type { GameState, Seat } from "@damdaman/engine"
import { layout } from "@damdaman/renderer"
import { expect } from "@playwright/test"
import type { Browser, Page } from "@playwright/test"

export type Player = { name: string; page: Page; seat: Seat }

const MATCH_URL = /\/match\?room=rm_/
const WEB_ORIGIN = "http://localhost:5173"

/**
 * Signs a new player in with `POST /auth/dev`, the route the dev form calls, in a context of their own so the two
 * players share no cookie. The form shows only under Vite's dev mode, and the route does not depend on it.
 */
export const signIn = async (browser: Browser, base: string) => {
	const name = `${base}-${Math.random().toString(36).slice(2, 7)}`
	const context = await browser.newContext()
	const page = await context.newPage()
	const response = await context.request.post("/auth/dev", {
		data: { name },
		headers: { origin: WEB_ORIGIN },
	})
	expect(response.ok()).toBe(true)
	await page.goto("/lobby")
	await expect(page).toHaveURL(/\/lobby$/)
	return { name, page }
}

/** From the lobby: Play, then Find a match with the setup's defaults (16 stones, Klasik). */
export const joinQueue = async (page: Page) => {
	await page.getByRole("button", { name: /Pick rules/ }).click()
	await page.getByRole("button", { name: "Find a match" }).click()
}

/** Two players in the queue are paired and both land on the match page. Resolves once the Room has started. */
export const startMatch = async (signedIn: ReadonlyArray<{ name: string; page: Page }>) => {
	for (const { page } of signedIn) {
		await joinQueue(page)
	}
	return seatPlayers(signedIn)
}

/** Reads each player's seat from the rules hint ("You play the ring stones" is A) and who moves first from the status. */
export const seatPlayers = async (signedIn: ReadonlyArray<{ name: string; page: Page }>) => {
	for (const { page } of signedIn) {
		await expect(page).toHaveURL(MATCH_URL)
		await expect(page.locator(".rules-hint")).toBeVisible()
	}
	const seated = await Promise.all(
		signedIn.map(async ({ name, page }): Promise<Player> => {
			const hint = (await page.locator(".rules-hint").textContent()) ?? ""
			return { name, page, seat: hint.includes("ring") ? "A" : "B" }
		}),
	)
	const [one, two] = seated
	if (!one || !two || one.seat === two.seat) {
		throw new Error("The two players did not get different seats")
	}
	const first = async () => {
		for (const { name, page } of seated) {
			if ((await page.locator(".status").textContent())?.includes(`${name} to move`)) {
				return name
			}
		}
		return null
	}
	await expect.poll(first).not.toBeNull()
	const name = await first()
	const firstSeat = seated.find((p) => p.name === name)?.seat ?? "A"
	return {
		players: [one, two],
		state: initialState(presetRules("klasik", 16), firstSeat),
	}
}

const playerOf = (players: ReadonlyArray<Player>, seat: Seat) => {
	const found = players.find((p) => p.seat === seat)
	if (!found) {
		throw new Error(`No player has seat ${seat}`)
	}
	return found
}

/**
 * Plays the engine's first legal turn for the player to move, tapping each point on the canvas the way a person would,
 * and waits until both screens say the other player is to move. The board has no element for a point, but every
 * renderer backend puts a point on the pixel `layout` gives it, so the test computes the pixel from the same function.
 * The engine is the oracle for what is legal, so the turns need no script. Its first legal turn makes the second
 * ply a capture, so a few plies cover a step, a jump and the Room's board update for both screens.
 */
export const playTurn = async (players: ReadonlyArray<Player>, state: GameState) => {
	const mover = playerOf(players, state.turn)
	const turn = legalTurns(state)[0]
	if (!turn) {
		throw new Error("The engine has no legal turn")
	}
	const result = applyTurn(state, turn)
	if (!result.ok) {
		throw new Error(`The engine rejected its own turn: ${result.error.reason}`)
	}
	const { page } = mover
	const canvas = page.getByRole("img", { name: "Dam-daman board" })
	await expect(page.locator(".status")).toHaveText(`${mover.name} to move`)
	await expect(canvas).toHaveAttribute("aria-busy", "false")
	// `aria-busy` only covers animations. The board drops taps until its renderer is up, and the skeleton shows until then.
	await expect(page.locator(".board .board-skeleton")).toHaveCount(0)
	await canvas.scrollIntoViewIfNeeded()
	const box = await canvas.boundingBox()
	if (!box) {
		throw new Error("The board has no box")
	}
	const where = layout(board(16), { width: box.width, height: box.height }, mover.seat)
	for (const point of turn.path) {
		const at = where.positions.get(point)
		if (!at) {
			throw new Error(`No pixel for ${point}`)
		}
		await page.mouse.click(box.x + at.x, box.y + at.y)
	}
	await page.locator(".actions").getByRole("button", { name: /^Play/ }).click()
	const next = playerOf(players, result.value.state.turn)
	for (const { page: watching } of players) {
		await expect(watching.locator(".status")).toHaveText(`${next.name} to move`)
	}
	return result.value.state
}

/** Resigns through the match foot and the confirm sheet. The opponent wins. */
export const resign = async ({ page }: Player) => {
	await page.locator(".match-foot").getByRole("button", { name: "Resign" }).click()
	await page.getByRole("dialog").getByRole("button", { name: "Resign", exact: true }).click()
}
