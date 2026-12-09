import { expect, test } from "@playwright/test"
import { playTurn, resign, signIn, startMatch } from "./helpers"

// Issue #91: after a queued match ends and the rematch window closes, Back to lobby must show Play, not "Return to the match".
test("the lobby shows Play after a finished match and a closed rematch window", async ({
	browser,
}) => {
	const signedIn = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	const { players, state } = await startMatch(signedIn)
	const [first] = players
	await playTurn(players, state)
	await resign(first)
	for (const { page } of players) {
		await expect(page.getByText("The rematch window has closed.")).toBeVisible({ timeout: 30_000 })
	}
	for (const { page } of players) {
		await page.getByRole("button", { name: "Back to lobby" }).click()
		await expect(page).toHaveURL(/\/lobby$/)
		await expect(page.getByRole("button", { name: /Return to the match/ })).toHaveCount(0, {
			timeout: 15_000,
		})
	}
})

// Issue #91: the heartbeat. The User object answers a raw `ping` with `pong` (the Hibernation API auto-response).
test("a ping on the lobby socket gets a pong", async ({ browser }) => {
	const { page } = await signIn(browser, "alice")
	const reply = await page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/ws/lobby`)
				ws.onmessage = (event: MessageEvent<string>) => {
					if (event.data === "pong") {
						ws.close()
						resolve(event.data)
					}
				}
				ws.onopen = () => ws.send("ping")
				ws.onclose = (event) => reject(new Error(`closed ${event.code}`))
			}),
	)
	expect(reply).toBe("pong")
})
