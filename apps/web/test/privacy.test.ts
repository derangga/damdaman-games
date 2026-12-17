import { describe, expect, test } from "bun:test"
import { renderToString } from "@solidjs/web"
import { h } from "./render"
import { inLocale, LOCALES } from "./locale"

// The router reads `window.location` when it loads, and Settings reads it through the router.
Object.defineProperty(globalThis, "window", {
	value: { location: { pathname: "/", search: "", href: "http://x/", origin: "http://x" } },
	configurable: true,
})
const { CONTACT_EMAIL, LAST_UPDATED, PrivacyPage } = await import("../src/app/PrivacyPage")
const { Landing } = await import("../src/app/Landing")
const { ABOUT_LINKS } = await import("../src/app/Settings")
const { screens } = await import("../src/app/router")

const page = (locale: (typeof LOCALES)[number]) =>
	inLocale(locale, () => renderToString(h(PrivacyPage)))

describe("the privacy page", () => {
	test("is the /privacy route, and Settings links to it", () => {
		expect(screens.privacy.path).toBe("/privacy")
		expect(ABOUT_LINKS.map((link) => link.to)).toContain("privacy")
	})

	test("the contact address is a mailto link in both languages", () => {
		expect(CONTACT_EMAIL).toBe("contact@rangga.site")
		for (const locale of LOCALES) {
			expect(page(locale)).toContain(`<a href="mailto:contact@rangga.site">contact@rangga.site</a>`)
		}
	})

	test("shows the last updated date in the language of the page", () => {
		expect(new Date(LAST_UPDATED).toISOString()).toBe("2026-12-17T00:00:00.000Z")
		expect(page("en")).toContain("Last updated 17 December 2026")
		expect(page("id")).toContain("Terakhir diperbarui 17 Desember 2026")
	})

	test("deletion is the Settings button, and the page says what it does and does not reach", () => {
		const en = page("en")
		expect(en).toContain("open Settings, then Account, then Delete account")
		expect(en).toContain("Deleted player")
		expect(en).toContain("cannot be undone")
		expect(en).toContain("Our database backups last up to 30 days")
		expect(en).toContain("Our server logs last up to 7 days")
		expect(en).toContain("It holds only your player id")
		expect(en).toContain("Deleting your account does not reach")
		expect(en).toContain("stay until you delete your account")
		expect(en).not.toContain("Write to us to delete")
		const id = page("id")
		expect(id).toContain("buka Pengaturan, lalu Akun, lalu Hapus akun")
		expect(id).toContain("Pemain yang dihapus")
	})

	test("the device list names the guest flag", () => {
		expect(page("en")).toContain("That you chose to play as a guest.")
	})

	test("a rating and its feedback are kept and deleted with the account", () => {
		expect(page("en")).toContain("deleting your account deletes it")
		expect(page("id")).toContain("menghapus akun juga menghapusnya")
	})

	test("the email is for a copy, a fix, and a player who can no longer sign in", () => {
		const html = page("en")
		expect(html).toContain("get a copy of the data we hold about you")
		expect(html).toContain("correct data that is wrong")
		expect(html).toContain("if you can no longer sign in to the Google or GitHub account you used")
	})

	test("the Landing consent line links to the page in both languages", () => {
		const landing = (locale: (typeof LOCALES)[number]) =>
			inLocale(locale, () => renderToString(h(Landing)))
		expect(landing("en")).toContain(
			`By continuing, you accept the <a href="/privacy">Privacy policy</a>.`,
		)
		expect(landing("id")).toContain(
			`Dengan melanjutkan, kamu menyetujui <a href="/privacy">Kebijakan privasi</a>.`,
		)
	})
})
