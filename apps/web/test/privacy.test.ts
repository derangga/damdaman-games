import { describe, expect, test } from "bun:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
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
	inLocale(locale, () => renderToStaticMarkup(createElement(PrivacyPage)))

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
		expect(new Date(LAST_UPDATED).toISOString()).toBe("2026-12-07T00:00:00.000Z")
		expect(page("en")).toContain("Last updated 7 December 2026")
		expect(page("id")).toContain("Terakhir diperbarui 7 Desember 2026")
	})

	test("the Landing consent line links to the page in both languages", () => {
		const landing = (locale: (typeof LOCALES)[number]) =>
			inLocale(locale, () => renderToStaticMarkup(createElement(Landing)))
		expect(landing("en")).toContain(
			`By continuing, you accept the <a href="/privacy">Privacy policy</a>.`,
		)
		expect(landing("id")).toContain(
			`Dengan melanjutkan, kamu menyetujui <a href="/privacy">Kebijakan privasi</a>.`,
		)
	})
})
