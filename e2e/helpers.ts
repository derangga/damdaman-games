import { applyTurn, board, initialState, legalTurns, pointId, presetRules } from "@damdaman/engine"
import type { GameState, PointId, Seat } from "@damdaman/engine"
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

/** Waits out the opening scene, which covers the match and takes its taps. */
export const openingOver = (page: Page) => expect(page.locator(".opening")).toHaveCount(0)

/** Reads each player's seat from the rules hint ("You play the ring stones" is A) and who moves first from the status. */
export const seatPlayers = async (signedIn: ReadonlyArray<{ name: string; page: Page }>) => {
	for (const { page } of signedIn) {
		await expect(page).toHaveURL(MATCH_URL)
		await expect(page.locator(".rules-hint")).toBeVisible()
		await openingOver(page)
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
		players: [one, two] as const,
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
 * Taps each point on the board canvas the way a person would, once the board is up and still. The board has no
 * element for a point, but every renderer backend puts a point on the pixel `layout` gives it, so the test computes the
 * pixel from the same function.
 */
export const tapPoints = async (page: Page, seat: Seat, points: ReadonlyArray<PointId>) => {
	await openingOver(page)
	const canvas = page.getByRole("img", { name: "Dam-daman board" })
	await expect(canvas).toHaveAttribute("aria-busy", "false")
	// `aria-busy` only covers animations. The board drops taps until its renderer is up, and the skeleton shows until then.
	await expect(page.locator(".board .board-skeleton")).toHaveCount(0)
	await canvas.scrollIntoViewIfNeeded()
	const box = await canvas.boundingBox()
	if (!box) {
		throw new Error("The board has no box")
	}
	const where = layout(board(16), { width: box.width, height: box.height }, seat)
	for (const point of points) {
		const at = where.positions.get(point)
		if (!at) {
			throw new Error(`No pixel for ${point}`)
		}
		await page.mouse.click(box.x + at.x, box.y + at.y)
	}
}

/**
 * Plays the engine's first legal turn for the player to move, tapping each point on the canvas the way a person would,
 * and waits until both screens say the other player is to move. The engine is the oracle for what is legal, so the turns need no script. Its first legal turn makes the second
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
	await expect(page.locator(".status")).toHaveText(`${mover.name} to move`)
	await tapPoints(page, mover.seat, turn.path)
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

const p = pointId

/** A step the player plays on the tutorial: the card text it shows, the points to tap, and what ends it. */
type TutorialStep = {
	text: string
	points: ReadonlyArray<PointId>
	end: "play" | "taps" | "dam"
}

/** The scripted lessons of `apps/web/src/tutorial/lessons.ts`, as the points the player taps. Each lesson ends on "Next lesson". */
const TUTORIAL: ReadonlyArray<ReadonlyArray<TutorialStep>> = [
	[
		{ text: "Your stones are at the bottom", points: [p(2, 2), p(2, 3)], end: "play" },
		{ text: "Stones can also step sideways", points: [p(2, 3), p(1, 3)], end: "play" },
		{ text: "Stones never step backward", points: [p(1, 3), p(1, 2)], end: "taps" },
		// The refused step left the stone at 1,3 picked, so only the landing is tapped.
		{ text: "To capture, jump over", points: [p(1, 5)], end: "play" },
	],
	[{ text: "After a capture", points: [p(2, 2), p(2, 4), p(2, 6)], end: "play" }],
	[
		{ text: "Move this stone forward", points: [p(0, 2), p(0, 3)], end: "play" },
		// Any 3 of the opponent's stones.
		{ text: "Your opponent could have captured", points: [p(0, 4), p(4, 5), p(3, 6)], end: "dam" },
	],
	[
		{ text: "Move to the tip", points: [p(2, 7), p(2, 8)], end: "play" },
		{ text: "A king slides", points: [p(2, 8), p(2, 5)], end: "play" },
	],
]

/** From the tutorial's first lesson: plays all four, so the card ends on its three ways out. */
export const playTutorial = async (page: Page) => {
	for (const [lesson, steps] of TUTORIAL.entries()) {
		for (const step of steps) {
			// The scripted reply comes after the move, and the card shows the next step once it has.
			await expect(page.locator(".lesson-body > div").first()).toContainText(step.text)
			if (step.end === "dam") {
				await page.getByRole("button", { name: /Call DAM/ }).click()
			}
			if (step.end === "play") {
				await tapPoints(page, "A", step.points)
				await page.locator(".actions").getByRole("button", { name: /^Play/ }).click()
				continue
			}
			// The tutorial reads the pick from the last render, so a second tap waits for the first to show.
			for (const point of step.points) {
				await tapPoints(page, "A", [point])
				await page.waitForTimeout(300)
			}
		}
		if (lesson < TUTORIAL.length - 1) {
			await page.getByRole("button", { name: "Next lesson" }).click()
		}
	}
	await expect(page.getByRole("button", { name: "Quick match" })).toBeVisible()
}

/** The caller's id, from the route the screens call. */
export const idOf = async (page: Page) => {
	const response = await page.context().request.get("/api/me")
	expect(response.ok()).toBe(true)
	// Read by pattern: e2e has no schema library, and an id has one fixed shape.
	const id = /"userId":"(us_[a-z2-7]{26})"/.exec(await response.text())?.[1]
	if (id === undefined) {
		throw new Error("GET /api/me did not answer with a userId")
	}
	return id
}

/** Two signed-in players who are friends already, made through the routes the screens call. */
export const signInFriends = async (browser: Browser) => {
	const alice = await signIn(browser, "alice")
	const budi = await signIn(browser, "budi")
	const send = await alice.page.context().request.post("/api/friends/requests", {
		data: { userId: await idOf(budi.page) },
		headers: { origin: WEB_ORIGIN },
	})
	expect(send.status()).toBe(204)
	const accept = await budi.page
		.context()
		.request.post(`/api/friends/requests/${await idOf(alice.page)}/accept`, {
			headers: { origin: WEB_ORIGIN },
		})
	expect(accept.status()).toBe(204)
	return { alice, budi }
}
