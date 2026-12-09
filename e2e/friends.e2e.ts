import { expect, test } from "@playwright/test"
import { signIn } from "./helpers"

/** What the Worker makes of a dev name: lowercase, with everything outside a-z, 0-9 and _ dropped. */
const usernameOf = (name: string) => name.toLowerCase().replaceAll(/[^a-z0-9_]/g, "")

test("two players become friends through a search and a request, then one removes the other, and both lists follow without a reload", async ({
	browser,
}) => {
	const alice = await signIn(browser, "alice")
	const budi = await signIn(browser, "budi")
	await alice.page.goto("/friends")
	await budi.page.goto("/friends")
	for (const { page } of [alice, budi]) {
		await expect(page.getByRole("heading", { name: "Friends", level: 1 })).toBeVisible()
		await expect(page.getByText("No friends yet.")).toBeVisible()
	}

	// Alice finds Budi by his exact username, and asks.
	await alice.page.getByLabel("Find a player").fill(usernameOf(budi.name))
	await alice.page.getByRole("button", { name: "Search", exact: true }).click()
	await expect(alice.page.getByText(`@${usernameOf(budi.name)}`)).toBeVisible()
	await alice.page.getByRole("button", { name: "Add", exact: true }).click()
	// The search clears and says where the request went, so Budi shows once, in the sent requests.
	await expect(alice.page.getByText(`Request sent to ${budi.name}.`)).toBeVisible()
	await expect(alice.page.getByLabel("Find a player")).toHaveValue("")
	await expect(alice.page.getByText("Requested", { exact: true }).first()).toBeVisible()
	await expect(
		alice.page.getByRole("list", { name: "Requests you sent" }).getByText(budi.name),
	).toBeVisible()

	// Budi's screen shows the request at once, with no reload.
	const incoming = budi.page.getByRole("list", { name: "Requests from other players" })
	await expect(incoming.getByText(alice.name)).toBeVisible()
	await incoming.getByRole("button", { name: "Accept" }).click()

	// Both lists show the friend. Alice's follows `friends:changed`.
	const friends = (page: typeof alice.page) => page.getByRole("region", { name: "Your friends" })
	await expect(friends(budi.page).getByText(alice.name)).toBeVisible()
	await expect(friends(alice.page).getByText(budi.name)).toBeVisible()
	await expect(alice.page.getByRole("list", { name: "Requests you sent" })).toHaveCount(0)
	await expect(incoming).toHaveCount(0)

	// The profile sheet: the record, the record against each other, and Remove with a question first.
	await friends(alice.page)
		.getByRole("button", { name: `Open the profile of ${budi.name}` })
		.click()
	const sheet = alice.page.getByRole("dialog", { name: budi.name })
	await expect(sheet).toBeVisible()
	await expect(sheet.getByText(`@${usernameOf(budi.name)}`)).toBeVisible()
	await expect(sheet.getByRole("heading", { name: "Their record" })).toBeVisible()
	await expect(sheet.getByRole("heading", { name: "You vs them" })).toBeVisible()
	await expect(sheet.getByText("Wins")).toHaveCount(2)

	// Escape closes it, and the next open starts without the question.
	await alice.page.keyboard.press("Escape")
	await expect(sheet).toBeHidden()
	await friends(alice.page)
		.getByRole("button", { name: `Open the profile of ${budi.name}` })
		.click()
	await sheet.getByRole("button", { name: "Remove friend" }).click()
	await expect(sheet.getByText(`Remove ${budi.name}?`)).toBeVisible()
	await sheet.getByRole("button", { name: "Keep friend" }).click()
	await expect(sheet.getByRole("button", { name: "Remove friend" })).toBeVisible()

	// A sheet closed while it asks opens again without the question.
	await sheet.getByRole("button", { name: "Remove friend" }).click()
	await expect(sheet.getByText(`Remove ${budi.name}?`)).toBeVisible()
	await alice.page.keyboard.press("Escape")
	await expect(sheet).toBeHidden()
	await friends(alice.page)
		.getByRole("button", { name: `Open the profile of ${budi.name}` })
		.click()
	await expect(sheet.getByText(`Remove ${budi.name}?`)).toHaveCount(0)
	await sheet.getByRole("button", { name: "Remove friend" }).click()
	await sheet.getByRole("button", { name: "Remove", exact: true }).click()

	// Alice's list is empty, and Budi's follows without a reload.
	await expect(sheet).toBeHidden()
	await expect(alice.page.getByText("No friends yet.")).toBeVisible()
	await expect(budi.page.getByText("No friends yet.")).toBeVisible()
})
