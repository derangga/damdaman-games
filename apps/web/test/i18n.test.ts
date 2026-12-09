import { afterEach, describe, expect, test } from "bun:test"
import { signInMessage } from "../src/auth/signin"
import type { SignInProblem } from "../src/auth/signin"
import { tabs } from "../src/app/shell-tabs"
import { resolveLocale } from "../src/locale"
import { m } from "../src/paraglide/messages.js"
import type * as RuntimeModule from "../src/paraglide/runtime.js"
import { en, id } from "./message-files"

type Runtime = typeof RuntimeModule

const globals = ["window", "localStorage", "navigator"] as const
const original = Object.fromEntries(
	globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
)

afterEach(() => {
	for (const name of globals) {
		const descriptor = original[name]
		if (descriptor) {
			Object.defineProperty(globalThis, name, descriptor)
		} else {
			Reflect.deleteProperty(globalThis, name)
		}
	}
})

let loads = 0

/**
 * The generated runtime as a browser with this saved choice and these languages would load it. The runtime reads
 * `window` once, when it loads, so each call loads a fresh copy under a new query string.
 */
const browserRuntime = async ({
	saved,
	languages,
	store = new Map<string, string>(),
}: {
	saved?: string
	languages: ReadonlyArray<string>
	/** The browser's storage. Pass one to keep it from one load to the next. */
	store?: Map<string, string>
}): Promise<Runtime> => {
	if (saved !== undefined) {
		store.set("PARAGLIDE_LOCALE", saved)
	}
	const storage = {
		removeItem: (key: string) => void store.delete(key),
		getItem: (key: string) => store.get(key) ?? null,
		setItem: (key: string, value: string) => void store.set(key, value),
	}
	Object.defineProperty(globalThis, "window", {
		value: { location: { href: "http://x/" } },
		configurable: true,
	})
	Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true })
	Object.defineProperty(globalThis, "navigator", { value: { languages }, configurable: true })
	loads += 1
	const runtime: Runtime = await import(`../src/paraglide/runtime.js?load=${loads}`)
	return runtime
}

describe("the language is picked in this order: a saved choice, the browser's language, English", () => {
	test("the compiled strategy is that order", async () => {
		const runtime = await browserRuntime({ languages: [] })
		expect(runtime.strategy).toEqual(["localStorage", "preferredLanguage", "baseLocale"])
		expect(runtime.baseLocale).toBe("en")
		expect(runtime.locales).toEqual(["en", "id"])
	})

	test("an Indonesian browser with nothing saved gets Bahasa Indonesia", async () => {
		expect((await browserRuntime({ languages: ["id-ID", "en"] })).getLocale()).toBe("id")
		expect((await browserRuntime({ languages: ["id"] })).getLocale()).toBe("id")
	})

	test("any other language, or none, gets English", async () => {
		expect((await browserRuntime({ languages: ["fr-FR", "de"] })).getLocale()).toBe("en")
		expect((await browserRuntime({ languages: ["en-US"] })).getLocale()).toBe("en")
		expect((await browserRuntime({ languages: [] })).getLocale()).toBe("en")
	})

	test("a saved choice beats the browser's language", async () => {
		expect((await browserRuntime({ saved: "en", languages: ["id-ID"] })).getLocale()).toBe("en")
		expect((await browserRuntime({ saved: "id", languages: ["en-US"] })).getLocale()).toBe("id")
	})

	test("a saved value that is not a language is ignored", async () => {
		expect((await browserRuntime({ saved: "xx", languages: ["id-ID"] })).getLocale()).toBe("id")
	})
})

describe("the language the browser asked for is not a choice", () => {
	test("the runtime alone saves what it detected", async () => {
		const store = new Map<string, string>()
		expect((await browserRuntime({ languages: ["id-ID"], store })).getLocale()).toBe("id")
		expect(store.get("PARAGLIDE_LOCALE")).toBe("id")
	})

	test("with nothing saved, the first read leaves storage empty and a later browser language is followed", async () => {
		const store = new Map<string, string>()
		const first = await browserRuntime({ languages: ["id-ID"], store })
		expect(resolveLocale(first, () => localStorage)).toBe("id")
		expect(store.size).toBe(0)
		const later = await browserRuntime({ languages: ["fr-FR"], store })
		expect(resolveLocale(later, () => localStorage)).toBe("en")
		expect(store.size).toBe(0)
	})

	test("a saved choice stays saved and keeps winning", async () => {
		const store = new Map<string, string>([["PARAGLIDE_LOCALE", "en"]])
		const runtime = await browserRuntime({ languages: ["id-ID"], store })
		expect(resolveLocale(runtime, () => localStorage)).toBe("en")
		expect(store.get("PARAGLIDE_LOCALE")).toBe("en")
	})

	test("a browser that refuses storage still gets a language", async () => {
		const runtime = await browserRuntime({ languages: ["id-ID"] })
		const refuse = () => {
			throw new Error("denied")
		}
		expect(resolveLocale(runtime, refuse)).toBe("id")
	})
})

describe("the message files", () => {
	test("English and Indonesian have the same keys", () => {
		expect([...id.keys()]).toEqual([...en.keys()])
	})

	test("every Indonesian message differs from its English one", () => {
		const untranslated = [...en].filter(
			([key, texts]) => id.get(key)?.join("|") === texts.join("|"),
		)
		expect(untranslated.map(([key]) => key)).toEqual([])
	})

	test("both languages keep the same placeholders", () => {
		/** The placeholders of all variants of a message, each once. */
		const names = (texts: ReadonlyArray<string>) =>
			[
				...new Set(
					texts.flatMap((text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1])),
				),
			].sort((a, b) => String(a).localeCompare(String(b)))
		for (const [key, texts] of en) {
			expect({ key, names: names(id.get(key) ?? []) }).toEqual({ key, names: names(texts) })
		}
	})
})

describe("the screens under Indonesian", () => {
	const inIndonesian = { locale: "id" } as const

	test("the tab labels are Indonesian", () => {
		expect(tabs.map((tab) => String(tab.label({}, inIndonesian)))).toEqual([
			"Main",
			"Teman",
			"Riwayat",
			"Pengaturan",
		])
	})

	test("each sign-in problem has its own Indonesian message", () => {
		const problems: ReadonlyArray<SignInProblem> = [
			"state_mismatch",
			"token_exchange",
			"profile",
			"email_not_verified",
			"denied",
			"provider_unavailable",
			"rate_limited",
			"unknown",
		]
		const texts = problems.map((problem) => signInMessage(problem))
		expect(new Set(texts).size).toBe(problems.length)
	})

	test("a count picks its plural form, and Indonesian has one form", () => {
		const stones = (count: number, locale: "en" | "id") =>
			String(m.stones_count({ count }, { locale }))
		expect([1, 10, 16].map((count) => stones(count, "en"))).toEqual([
			"1 stone",
			"10 stones",
			"16 stones",
		])
		expect([1, 10, 16].map((count) => stones(count, "id"))).toEqual([
			"1 bidak",
			"10 bidak",
			"16 bidak",
		])
		expect(String(m.ring_label({ seconds: 1 }, { locale: "en" }))).toBe("1 second left")
		expect(String(m.card_label({ name: "Sekar", count: 3 }, inIndonesian))).toBe(
			"Sekar, sisa 3 bidak",
		)
	})

	test("a message with a placeholder fills it in", () => {
		expect(String(m.settings_signed_in_with({ provider: "Google" }, inIndonesian))).toBe(
			"Masuk dengan Google",
		)
		expect(String(m.settings_signed_in_with({ provider: "Google" }, { locale: "en" }))).toBe(
			"Signed in with Google",
		)
	})
})
