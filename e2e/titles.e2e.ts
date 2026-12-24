import { expect, test } from "@playwright/test"
import { openingOver, resign, signIn, signInFriends, startMatch } from "./helpers"

// D1 has limits that the SQLite in the unit tests does not, so the title queries run once on the real thing.
test("a player earns a title from the computer, wears it, and cannot wear a locked one", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	const headers = { origin: "http://localhost:5173" }
	const won = await page.request.post("/api/titles/computer", { headers, data: { level: "hard" } })
	expect(await won.json()).toEqual({ unlocked: ["rahwana"] })
	const wear = (title: string) => page.request.put("/api/me/title", { headers, data: { title } })
	expect((await wear("kebal")).status()).toBe(403)
	expect((await wear("rahwana")).status()).toBe(204)
	const titles = await page.request.get("/api/titles")
	expect(await titles.json()).toMatchObject({
		unlocked: [{ title: "rahwana" }],
		wearing: "rahwana",
	})
})

test("a player wears a title on the Titles screen, and a friend sees it on the profile", async ({
	browser,
}) => {
	const { alice, budi } = await signInFriends(browser)
	const won = await alice.page.request.post("/api/titles/computer", {
		headers: { origin: "http://localhost:5173" },
		data: { level: "hard" },
	})
	expect(won.ok()).toBe(true)
	await alice.page.goto("/settings/titles")
	await alice.page.getByRole("button", { name: "Wear Rahwana Slayer" }).click()
	await expect(alice.page.getByRole("button", { name: "Take it off" })).toBeVisible()

	await budi.page.goto("/friends")
	await budi.page.getByRole("button", { name: `Open the profile of ${alice.name}` }).click()
	const sheet = budi.page.getByRole("dialog", { name: alice.name })
	await expect(sheet.getByRole("img", { name: "Rahwana Slayer" })).toBeVisible()
})

test("a win from the match before does not count as a win over the computer", async ({
	browser,
}) => {
	const signedIn = [await signIn(browser, "alice"), await signIn(browser, "budi")]
	const { players } = await startMatch(signedIn)
	const winner = players.find((player) => player.seat === "A")
	const loser = players.find((player) => player.seat === "B")
	if (!winner || !loser) {
		throw new Error("a seat is empty")
	}
	await resign(loser)
	await winner.page.getByRole("button", { name: "Back to lobby" }).click()
	await winner.page.getByRole("button", { name: /Play vs computer/ }).click()
	await winner.page.getByRole("button", { name: "Hard", exact: true }).click()
	await openingOver(winner.page)
	const titles = await winner.page.request.get("/api/titles")
	expect(await titles.json()).toEqual({ unlocked: [], wearing: null })
})
