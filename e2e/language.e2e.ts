import { readFileSync } from "node:fs"
import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"
import { signIn } from "./helpers"

/** A message file as `key: text`, without the schema link. */
const messagesOf = (name: string): ReadonlyMap<string, string> => {
	const file: Record<string, string> = JSON.parse(
		readFileSync(new URL(`../apps/web/messages/${name}.json`, import.meta.url), "utf8"),
	)
	return new Map(Object.entries(file).filter(([key]) => key !== "$schema"))
}
const indonesian = messagesOf("id")
const asked = new Set(indonesian.values())
/** The English texts the Indonesian screens must not show. A text both files share, such as "Main", cannot tell them apart. */
const english = [...messagesOf("en").values()].filter((text) => !asked.has(text))

const expectNoEnglish = async (page: Page) => {
	const shown = await page.locator("body").innerText()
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
