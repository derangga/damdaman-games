import { afterEach, describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import { RegistryContext } from "@effect/atom-react"
import { AtomRegistry } from "effect/reactivity"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { failure, stubFetch } from "./fake-fetch"
import { inLocale } from "./locale"
import type { LOCALES } from "./locale"

// The router reads `window.location` when it loads, and the screens read it when they render.
Object.defineProperty(globalThis, "window", {
	value: { location: { pathname: "/", search: "", href: "http://x/", origin: "http://x" } },
	configurable: true,
})
const { deleteAccount, markAccountDeleted, takeAccountDeleted } = await import("../src/auth/api")
const { Landing } = await import("../src/app/Landing")
const { Settings } = await import("../src/app/Settings")

let stub: ReturnType<typeof stubFetch>
afterEach(() => stub?.restore())

describe("deleteAccount", () => {
	test("a 204 is deleted, sent as DELETE /api/me", async () => {
		stub = stubFetch(() => new Response(null, { status: 204 }))
		expect(await deleteAccount()).toBe("deleted")
		expect(stub.asked[0]).toMatchObject({ method: "DELETE" })
		expect(stub.asked[0]!.url.pathname).toBe("/api/me")
	})

	test("a 409 is in_match", async () => {
		stub = stubFetch(() => failure(Api.InMatch, new Api.InMatch(), 409))
		expect(await deleteAccount()).toBe("in_match")
	})

	test.each([
		["401", () => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401)],
		["403", () => failure(Api.BadOrigin, new Api.BadOrigin(), 403)],
		["503 D1", () => failure(Api.D1Failed, new Api.D1Failed(), 503)],
		["503 user", () => failure(Api.UserUnavailable, new Api.UserUnavailable(), 503)],
		["a network error", () => new TypeError("offline")],
		["a body that is not JSON", () => new Response("<html>", { status: 500 })],
	])("%s is failed, not a throw", async (_, answer) => {
		stub = stubFetch(answer)
		expect(await deleteAccount()).toBe("failed")
	})
})

describe("the account-deleted notice", () => {
	const landing = (locale: (typeof LOCALES)[number]) =>
		inLocale(locale, () => renderToStaticMarkup(createElement(Landing)))

	test("shows once after markAccountDeleted, then not on the next mount", () => {
		expect(landing("en")).not.toContain("Your account was deleted.")
		markAccountDeleted()
		expect(landing("en")).toContain(
			`role="alert" class="landing-error">Your account was deleted.</p>`,
		)
		expect(landing("en")).not.toContain("Your account was deleted.")
	})

	test("is in Bahasa Indonesia too", () => {
		markAccountDeleted()
		expect(landing("id")).toContain("Akun kamu sudah dihapus.")
	})

	test("takeAccountDeleted is true once", () => {
		markAccountDeleted()
		expect(takeAccountDeleted()).toBe(true)
		expect(takeAccountDeleted()).toBe(false)
	})
})

describe("the Delete account dialog", () => {
	const settings = (locale: (typeof LOCALES)[number]) =>
		inLocale(locale, () =>
			renderToStaticMarkup(
				createElement(
					RegistryContext.Provider,
					{ value: AtomRegistry.make() },
					createElement(Settings),
				),
			),
		)

	test("Delete account sits below Sign out, and its dialog keeps the safe choice first", () => {
		const html = settings("en")
		expect(html.indexOf(">Sign out<")).toBeLessThan(html.indexOf(`class="settings-delete"`))
		const dialog = html.slice(html.indexOf(`aria-labelledby="settings-delete-title"`))
		expect(dialog).toContain("Delete your account?")
		expect(dialog).toContain("Deleted player")
		expect(dialog.indexOf(">Cancel<")).toBeLessThan(dialog.indexOf(">Delete<"))
	})

	test("is in Bahasa Indonesia too", () => {
		const html = settings("id")
		expect(html).toContain("Hapus akun kamu?")
		expect(html).toContain(">Batal<")
	})
})
