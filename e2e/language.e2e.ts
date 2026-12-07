import { readFileSync } from "node:fs"
import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { playTurn, signIn, startMatch } from "./helpers"

/** A message is a text, or a list of plural variants with one text per case. */
type Message = string | Array<{ match: Record<string, string> }>

/** The texts of a message file, one per message or per plural case, without the schema link. */
const textsOf = (name: string): ReadonlyArray<string> => {
	const file: Record<string, Message> = JSON.parse(
		readFileSync(new URL(`../apps/web/messages/${name}.json`, import.meta.url), "utf8"),
	)
	return Object.entries(file)
		.filter(([key]) => key !== "$schema")
		.flatMap(([, message]) =>
			Array.isArray(message) ? message.flatMap((v) => Object.values(v.match)) : [message],
		)
}
const asked = new Set(textsOf("id"))
/**
 * The English texts the Indonesian screens must not show. A text both files share, such as "Main", cannot tell them
 * apart. A text with a placeholder counts by its fixed parts of 4 letters or more.
 */
const english = textsOf("en")
	.filter((text) => !asked.has(text))
	.flatMap((text) =>
		text.includes("{")
			? text
					.split(/\{\w+\}/)
					.map((part) => part.trim())
					.filter((part) => part.length >= 4 && !asked.has(part))
			: [text],
	)

/** Everything a person reads on the page: its text and the aria-labels that a screen reader says. */
const readOn = async (page: Page) => {
	const labels = await page
		.locator("[aria-label]")
		.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label") ?? ""))
	return [await page.locator("body").innerText(), ...labels].join("\n")
}

const expectNoEnglish = async (page: Page) => {
	const shown = await readOn(page)
	for (const text of english) {
		expect(shown, `English text "${text}" on ${page.url()}`).not.toContain(text)
	}
}

const html = (page: Page) => page.locator("html")

test("an Indonesian browser gets Bahasa Indonesia, and the landing toggle changes and keeps the choice", async ({
	browser,
}) => {
	const context = await browser.newContext({ locale: "id-ID" })
	const page = await context.newPage()
	// An Indonesian browser with nothing saved gets Bahasa Indonesia.
	await page.goto("/")
	await expect(html(page)).toHaveAttribute("lang", "id")
	await expect(page.getByRole("link", { name: "Lanjutkan dengan Google" })).toBeVisible()
	await expectNoEnglish(page)
	// What the browser asked for is not a saved choice.
	expect(await page.evaluate(() => localStorage.getItem("PARAGLIDE_LOCALE"))).toBeNull()
	// A sign-in problem reads in the same language.
	await page.goto("/?signin_error=denied")
	await expect(page.getByRole("alert")).toHaveText(/membatalkan proses masuk/)
	// The toggle switches to English, and the choice beats the Indonesian browser, also after a reload.
	await page.getByRole("radio", { name: "English" }).check()
	await expect(html(page)).toHaveAttribute("lang", "en")
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
	await page.reload()
	await expect(html(page)).toHaveAttribute("lang", "en")
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
	await page.getByRole("radio", { name: "Bahasa Indonesia" }).check()
	await expect(html(page)).toHaveAttribute("lang", "id")
	await context.close()
})

test("a visitor with the pinned English browser sees English", async ({ page }) => {
	await page.goto("/")
	await expect(html(page)).toHaveAttribute("lang", "en")
	await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible()
})

test("the Settings language block switches the shell and settings to Indonesian and keeps it", async ({
	browser,
}) => {
	const { page } = await signIn(browser, "alice")
	await page.getByRole("link", { name: "Settings" }).first().click()
	await expect(page).toHaveURL(/\/settings$/)
	await page.getByRole("radio", { name: "Bahasa Indonesia" }).check()
	await expect(html(page)).toHaveAttribute("lang", "id")
	await expect(page.getByRole("heading", { name: "Pengaturan", level: 1 })).toBeVisible()
	await expectNoEnglish(page)
	await expect(page.getByRole("link", { name: "Riwayat" }).first()).toBeVisible()
	await page.reload()
	await expect(html(page)).toHaveAttribute("lang", "id")
	await expect(page.getByRole("heading", { name: "Pengaturan", level: 1 })).toBeVisible()
	await page.getByRole("radio", { name: "English" }).check()
	await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
})

test("the lobby, setup, match, result and history screens read in Indonesian", async ({
	browser,
}) => {
	const players = await Promise.all([signIn(browser, "alice"), signIn(browser, "budi")])
	const { players: seated, state } = await startMatch(players)
	// One move, so the move list has a row to translate.
	await playTurn(seated, state)
	for (const { page } of seated) {
		await page.evaluate(() => localStorage.setItem("PARAGLIDE_LOCALE", "id"))
		await page.reload()
		await expect(html(page)).toHaveAttribute("lang", "id")
		await expect(page.getByRole("button", { name: "Menu pertandingan" })).toBeVisible()
		await expect(page.locator(".status")).toBeVisible()
		await expectNoEnglish(page)
	}
	const [loser, winner] = seated
	if (!loser || !winner) {
		throw new Error("Both seats should be taken")
	}
	await loser.page.locator(".match-foot").getByRole("button", { name: "Menyerah" }).click()
	await loser.page
		.getByRole("dialog")
		.getByRole("button", { name: "Menyerah", exact: true })
		.click()
	await expect(winner.page.getByRole("heading", { name: "Kamu menang!" })).toBeVisible()
	await expect(loser.page.getByRole("heading", { name: `${winner.name} menang` })).toBeVisible()
	await expect(loser.page.getByText("1 langkah")).toBeVisible()
	await expectNoEnglish(winner.page)
	await expectNoEnglish(loser.page)
	// Back to the lobby, then Setup and History, on the same page.
	const { page } = loser
	await page.getByRole("button", { name: "Kembali ke lobi" }).click()
	await expect(page).toHaveURL(/\/lobby$/)
	await expect(page.getByRole("button", { name: /Pilih aturan/ })).toBeVisible()
	await expectNoEnglish(page)
	await page.getByRole("button", { name: /Pilih aturan/ }).click()
	await expect(page).toHaveURL(/\/setup$/)
	await expect(page.getByRole("heading", { name: "Atur pertandingan", level: 1 })).toBeVisible()
	await expectNoEnglish(page)
	await page.getByRole("link", { name: "Riwayat" }).first().click()
	await expect(page.getByRole("heading", { name: "Riwayat", level: 1 })).toBeVisible()
	await expect(page.locator(".history-outcome:visible").first()).toBeVisible()
	await expectNoEnglish(page)
})
