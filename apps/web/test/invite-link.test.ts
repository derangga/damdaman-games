import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { InviteId, UserId } from "@damdaman/protocol"
import { Schema } from "effect"
import { openInvite } from "../src/lobby/api"
import { inviteUrl, parseInvitePath, savePendingInvite, takePendingInvite } from "../src/lobby/link"
import { failure, stubFetch } from "./fake-fetch"

const from = `us_${"a".repeat(26)}` as UserId
const inviteId = `iv_${"b".repeat(26)}` as InviteId
const path = `/i/${from}/${inviteId}`

describe("invite path", () => {
	test("inviteUrl and parseInvitePath agree", () => {
		expect(inviteUrl("https://dam.example", { from, inviteId })).toBe(`https://dam.example${path}`)
		expect(parseInvitePath(path)).toEqual({ from, inviteId })
	})

	test.each([
		["no path", ""],
		["wrong prefix", `/x/${from}/${inviteId}`],
		["ids swapped", `/i/${inviteId}/${from}`],
		["a missing id", `/i/${from}`],
		["a trailing segment", `${path}/more`],
		["a trailing slash", `${path}/`],
		["a bad id", `/i/us_short/${inviteId}`],
		["a full URL", `https://evil.example${path}`],
		["a protocol-relative URL", `//evil.example${path}`],
		["a query smuggled into the id", `/i/${from}/${inviteId}?next=//evil.example`],
	])("parseInvitePath rejects %s", (_name, bad) => {
		expect(parseInvitePath(bad)).toBeNull()
	})
})

describe("pending invite", () => {
	const store = new Map<string, string>()
	beforeEach(() => {
		store.clear()
		;(globalThis as { sessionStorage?: unknown }).sessionStorage = {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value),
			removeItem: (key: string) => void store.delete(key),
		}
	})
	afterEach(() => {
		delete (globalThis as { sessionStorage?: unknown }).sessionStorage
	})

	test("is kept once and then cleared", () => {
		savePendingInvite(path)
		expect(takePendingInvite()).toEqual({ from, inviteId })
		expect(takePendingInvite()).toBeNull()
	})

	test("keeps only a path that parses", () => {
		savePendingInvite("//evil.example/i/x/y")
		savePendingInvite("/lobby")
		expect(store.size).toBe(0)
		expect(takePendingInvite()).toBeNull()
	})

	test("re-parses what it reads, so a planted value gives nothing", () => {
		store.set("damdaman:pendingInvite", "https://evil.example")
		expect(takePendingInvite()).toBeNull()
		expect(store.size).toBe(0)
	})

	test("storage that throws is not fatal", () => {
		const boom = () => {
			throw new Error("SecurityError")
		}
		;(globalThis as { sessionStorage?: unknown }).sessionStorage = {
			getItem: boom,
			setItem: boom,
			removeItem: boom,
		}
		expect(() => savePendingInvite(path)).not.toThrow()
		expect(takePendingInvite()).toBeNull()
	})
})

describe("openInvite", () => {
	let stub: ReturnType<typeof stubFetch>
	afterEach(() => stub.restore())
	const link = { from, inviteId }

	test("posts the link as JSON", async () => {
		stub = stubFetch(() => new Response(null, { status: 204 }))
		await openInvite(link)
		const [asked] = stub.asked
		expect(asked!.url.pathname).toBe("/api/invites/open")
		expect(asked!.method).toBe("POST")
		expect(JSON.parse(asked!.body!)).toEqual(link)
	})

	test("204 is delivered", async () => {
		stub = stubFetch(() => new Response(null, { status: 204 }))
		expect(await openInvite(link)).toEqual({ kind: "delivered" })
	})

	test.each(["declined", "expired", "cancelled", "busy", "accepted_elsewhere"] as const)(
		"InviteClosed with the reason %s is closed",
		async (reason) => {
			stub = stubFetch(() => failure(Api.InviteClosed, new Api.InviteClosed({ reason }), 404))
			expect(await openInvite(link)).toEqual({ kind: "closed", reason })
		},
	)

	test("InviteTaken is taken, InvalidTarget is self, NotSignedIn is signed out", async () => {
		stub = stubFetch(() => failure(Api.InviteTaken, new Api.InviteTaken(), 409))
		expect(await openInvite(link)).toEqual({ kind: "taken" })
		stub.restore()
		stub = stubFetch(() => failure(Api.InvalidTarget, new Api.InvalidTarget(), 400))
		expect(await openInvite(link)).toEqual({ kind: "self" })
		stub.restore()
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await openInvite(link)).toEqual({ kind: "signedOut" })
	})

	test("a malformed link, a 400 with no body, is unavailable and not self", async () => {
		stub = stubFetch(() => new Response(null, { status: 400 }))
		expect(await openInvite(link)).toEqual({ kind: "unavailable" })
	})

	test("anything else is unavailable", async () => {
		const closed = new Api.InviteClosed({ reason: "expired" })
		for (const answer of [
			() => failure(Api.BadOrigin, new Api.BadOrigin(), 403),
			() => failure(Api.D1Failed, new Api.D1Failed(), 503),
			() => failure(Api.UserUnavailable, new Api.UserUnavailable(), 503),
			() => new Response(null, { status: 500 }),
			() => new Response("not json", { status: 404 }),
			// A reason no one knows, and the body the Worker sent before the contract.
			() =>
				Response.json(
					{ ...Schema.encodeSync(Api.InviteClosed)(closed), reason: "mystery" },
					{ status: 404 },
				),
			() => Response.json({ error: "InviteClosed", reason: "expired" }, { status: 404 }),
		]) {
			stub = stubFetch(answer)
			expect(await openInvite(link)).toEqual({ kind: "unavailable" })
			stub.restore()
		}
		stub = stubFetch(() => new TypeError("network down"))
		expect(await openInvite(link)).toEqual({ kind: "unavailable" })
	})
})
