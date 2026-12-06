import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { InviteId, UserId } from "@damdaman/protocol"
import { openInvite } from "../src/lobby/api"
import { inviteUrl, parseInvitePath, savePendingInvite, takePendingInvite } from "../src/lobby/link"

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
	const realFetch = globalThis.fetch
	let calls: Array<[string, RequestInit]> = []
	beforeEach(() => {
		calls = []
	})
	afterEach(() => {
		globalThis.fetch = realFetch
	})
	const answer = (response: Response | Error) => {
		globalThis.fetch = ((url: string, init: RequestInit) => {
			calls.push([url, init])
			return response instanceof Error ? Promise.reject(response) : Promise.resolve(response)
		}) as typeof fetch
	}

	test("posts the link as JSON", async () => {
		answer(new Response(null, { status: 204 }))
		await openInvite({ from, inviteId })
		const [url, init] = calls[0]!
		expect(url).toBe("/api/invites/open")
		expect(init.method).toBe("POST")
		expect(JSON.parse(init.body as string)).toEqual({ from, inviteId })
	})

	test("204 is delivered", async () => {
		answer(new Response(null, { status: 204 }))
		expect(await openInvite({ from, inviteId })).toEqual({ kind: "delivered" })
	})

	test.each(["declined", "expired", "cancelled", "busy", "accepted_elsewhere"] as const)(
		"404 with the reason %s is closed",
		async (reason) => {
			answer(Response.json({ error: "InviteClosed", reason }, { status: 404 }))
			expect(await openInvite({ from, inviteId })).toEqual({ kind: "closed", reason })
		},
	)

	test("409 is taken, 400 is self, 401 is signed out", async () => {
		answer(new Response(null, { status: 409 }))
		expect(await openInvite({ from, inviteId })).toEqual({ kind: "taken" })
		answer(new Response(null, { status: 400 }))
		expect(await openInvite({ from, inviteId })).toEqual({ kind: "self" })
		answer(new Response(null, { status: 401 }))
		expect(await openInvite({ from, inviteId })).toEqual({ kind: "signedOut" })
	})

	test("anything else is unavailable", async () => {
		for (const response of [
			new Response(null, { status: 503 }),
			new Response(null, { status: 500 }),
			new Response("not json", { status: 404 }),
			Response.json({ error: "InviteClosed", reason: "mystery" }, { status: 404 }),
			Response.json({ error: "Other", reason: "expired" }, { status: 404 }),
		]) {
			answer(response)
			expect(await openInvite({ from, inviteId })).toEqual({ kind: "unavailable" })
		}
		answer(new TypeError("network down"))
		expect(await openInvite({ from, inviteId })).toEqual({ kind: "unavailable" })
	})
})
