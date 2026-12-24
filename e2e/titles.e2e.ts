import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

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
