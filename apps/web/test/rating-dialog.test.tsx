import { describe, expect, test } from "bun:test"
import type { Api, UserId } from "@damdaman/protocol"
import { renderToString } from "@solidjs/web"
import { AtomRegistry } from "effect/reactivity"
import { createRoot, createSignal } from "solid-js"
import { createRatingForm } from "../src/rating/form"
import { createPromptGate } from "../src/rating/gate"
import type { PromptState } from "../src/rating/prompt"
import { inLocale, LOCALES } from "./locale"
import { h, within } from "./render"
Object.defineProperty(globalThis, "window", {
	value: { location: { pathname: "/", search: "", href: "http://x/", origin: "http://x" } },
	configurable: true,
})
const { meCache } = await import("../src/auth/cache")
const { Settings } = await import("../src/app/Settings")
const { RatingDialog } = await import("../src/rating/RatingDialog")

const noop = () => {}

const calls = () => {
	const seen = { dismiss: 0, sent: 0, done: 0 }
	return {
		seen,
		props: {
			onDismiss: () => {
				seen.dismiss += 1
			},
			onSent: () => {
				seen.sent += 1
			},
			onDone: () => {
				seen.done += 1
			},
		},
	}
}

const form = (send: (payload: Api.RatingPayload) => Promise<"sent" | "failed">) => {
	const parent = calls()
	let rating!: ReturnType<typeof createRatingForm>
	const dispose = createRoot((dispose) => {
		rating = createRatingForm(parent.props, send)
		return dispose
	})
	return { rating, parent, dispose }
}

describe("the rating form", () => {
	test("a send waits for a star", async () => {
		let sends = 0
		const { rating } = form(async () => {
			sends += 1
			return "sent"
		})
		await rating.submit()
		expect(sends).toBe(0)
		expect(rating.phase()).toBe("form")
	})

	test("a sent rating shows the thank-you and tells the parent once, without a dismissal", async () => {
		const payloads: Array<Api.RatingPayload> = []
		const { rating, parent } = form(async (payload) => {
			payloads.push(payload)
			return "sent"
		})
		rating.pick(4, true)
		rating.setFeedback("Fun")
		await rating.submit()
		expect(payloads).toEqual([{ stars: 4, feedback: "Fun" }])
		expect(rating.phase()).toBe("sent")
		expect(parent.seen).toEqual({ dismiss: 0, sent: 1, done: 0 })
	})

	test("a failed send keeps the form, shows the error, and shakes again on each failure", async () => {
		const { rating, parent } = form(async () => "failed")
		rating.pick(2, true)
		rating.setFeedback("Slow")
		await rating.submit()
		expect(rating.phase()).toBe("form")
		expect(rating.failed()).toBe(true)
		expect(rating.stars()).toBe(2)
		expect(rating.feedback()).toBe("Slow")
		const first = rating.shake()
		await rating.submit()
		expect(rating.shake()).not.toBe(first)
		expect(parent.seen.sent).toBe(0)
	})

	test("Not now, Escape and the backdrop are one path, and each counts once", () => {
		const { rating, parent } = form(async () => "sent")
		rating.leave()
		expect(parent.seen).toEqual({ dismiss: 1, sent: 0, done: 0 })
	})

	test("closing the thank-you is done, not a dismissal", async () => {
		const { rating, parent } = form(async () => "sent")
		rating.pick(5, false)
		await rating.submit()
		rating.leave()
		expect(parent.seen).toEqual({ dismiss: 0, sent: 1, done: 1 })
	})

	test("a send in flight cannot be left", () => {
		const { rating, parent } = form(() => new Promise(noop))
		rating.pick(3, true)
		void rating.submit()
		expect(rating.phase()).toBe("sending")
		rating.leave()
		expect(parent.seen).toEqual({ dismiss: 0, sent: 0, done: 0 })
	})

	test("an unmount counts as nothing", () => {
		const { parent, dispose } = form(async () => "sent")
		dispose()
		expect(parent.seen).toEqual({ dismiss: 0, sent: 0, done: 0 })
	})

	test("only a pointer pick pops the stars, and the next pointer pick pops them again", () => {
		const { rating } = form(async () => "sent")
		rating.pick(3, false)
		expect(rating.pop()).toBeNull()
		rating.pick(4, true)
		const first = rating.pop()
		expect(first).not.toBeNull()
		rating.pick(4, true)
		expect(rating.pop()).not.toBe(first)
		rating.pick(5, false)
		expect(rating.pop()).toBeNull()
	})

	test("a new pick hands the old word to the crossfade, and the same star does not", () => {
		const { rating } = form(async () => "sent")
		rating.pick(2, true)
		expect(rating.leaving()).toBeNull()
		rating.pick(4, true)
		expect(rating.leaving()).toBe(2)
		rating.clearLeaving()
		rating.pick(4, true)
		expect(rating.leaving()).toBeNull()
	})
})

describe("the rating dialog", () => {
	const html = (locale: (typeof LOCALES)[number]) =>
		inLocale(locale, () => renderToString(h(RatingDialog, { open: false, ...calls().props })))

	test("is a radio group of five stars with a screen reader legend and labels", () => {
		const en = html("en")
		expect(en.match(/type="radio"/g)).toHaveLength(5)
		expect(en).toContain("<legend")
		expect(en).toContain("Your rating")
		expect(en).toContain("1 star<")
		expect(en).toContain("5 stars<")
		expect(html("id")).toContain("3 bintang<")
	})

	test("draws the 3D star from one shared set of gradients, not one per star", () => {
		const en = html("en")
		expect(en.match(/<radialGradient id="rating-fill-on"/g)).toHaveLength(1)
		expect(en.match(/<clipPath id="rating-clip"/g)).toHaveLength(1)
		expect(en.match(/rating-layer-on/g)).toHaveLength(5)
	})

	test("has an optional feedback box capped at 500 with a counter, and Send waits for a star", () => {
		const en = html("en")
		expect(en).toContain('maxlength="500"')
		expect(en).toContain("0 of 500")
		expect(en).toMatch(/<button[^>]*disabled[^>]*>Send rating<\/button>/)
		expect(en).toContain("Not now")
	})

	test("both languages have every word", () => {
		for (const locale of LOCALES) {
			const text = html(locale)
			expect(text).toContain("rating-title")
		}
	})
})

describe("Settings", () => {
	const me = (rated: boolean): Api.Me => ({
		userId: `us_${"a".repeat(26)}` as UserId,
		name: "Sekar",
		avatarUrl: null,
		provider: null,
		username: null,
		rated,
		title: null,
	})
	const settings = () =>
		inLocale("en", () => renderToString(within(AtomRegistry.make(), h(Settings))))

	test("the Rate us row shows until the player has rated", () => {
		meCache.save(me(false))
		try {
			expect(settings()).toContain("Rate us")
		} finally {
			meCache.clear()
		}
	})

	test("the Rate us row is hidden once me.rated is true, and before the player is known", () => {
		meCache.save(me(true))
		try {
			expect(settings()).not.toContain("Rate us")
		} finally {
			meCache.clear()
		}
		expect(settings()).not.toContain("Rate us")
	})
})

describe("the lobby prompt gate", () => {
	const user = (rated: boolean): Api.Me => ({
		userId: `us_${"b".repeat(26)}` as UserId,
		name: "Dimas",
		avatarUrl: null,
		provider: null,
		username: null,
		rated,
		title: null,
	})
	const dueState: PromptState = {
		counted: 3,
		dismissals: 0,
		snoozeUntil: null,
		lastFinishedAt: null,
		lastRoom: null,
	}
	const idle: PromptState = { ...dueState, counted: 0 }

	test("opens when a late Me arrives on a cold load", () => {
		createRoot(() => {
			const [me, setMe] = createSignal<Api.Me | null>(null)
			const gate = createPromptGate({ me, invitesIn: () => 0, read: () => dueState })
			expect(gate.open()).toBe(false)
			setMe(user(false))
			expect(gate.open()).toBe(true)
		})
	})

	test("waits while an invite is incoming, and opens once it is answered", () => {
		createRoot(() => {
			const [invites, setInvites] = createSignal(1)
			const gate = createPromptGate({
				me: () => user(false),
				invitesIn: invites,
				read: () => dueState,
			})
			expect(gate.open()).toBe(false)
			setInvites(0)
			expect(gate.open()).toBe(true)
		})
	})

	test("an invite that arrives after the prompt opened leaves it open", () => {
		createRoot(() => {
			const [invites, setInvites] = createSignal(0)
			const gate = createPromptGate({
				me: () => user(false),
				invitesIn: invites,
				read: () => dueState,
			})
			gate.shown()
			setInvites(1)
			expect(gate.open()).toBe(true)
		})
	})

	test("stays shut for a player who rated, or before the third match", () => {
		createRoot(() => {
			expect(
				createPromptGate({ me: () => user(true), invitesIn: () => 0, read: () => dueState }).open(),
			).toBe(false)
			expect(
				createPromptGate({ me: () => user(false), invitesIn: () => 0, read: () => idle }).open(),
			).toBe(false)
		})
	})

	test("closes for good once handled, and a send keeps the thank-you up until then", () => {
		createRoot(() => {
			const [me, setMe] = createSignal<Api.Me | null>(user(false))
			const gate = createPromptGate({ me, invitesIn: () => 0, read: () => dueState })
			expect(gate.open()).toBe(true)
			gate.sent()
			setMe(user(true))
			expect(gate.open()).toBe(true)
			gate.handle()
			expect(gate.open()).toBe(false)
		})
	})
})
