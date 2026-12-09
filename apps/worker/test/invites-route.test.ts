import { describe, expect, test } from "bun:test"
import { Api, OpenInvite } from "@damdaman/protocol"
import type { InviteClosedReason, InviteId, PlayerCard, UserId } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { InvalidTarget, InviteClosed, InviteTaken } from "../src/domain/invite.ts"
import { layerRoutes } from "../src/http/routes.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import { UserNs } from "../src/services/user-ns.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeRoomNs } from "./room-fakes.ts"
import { bodyOf } from "./wire.ts"

const origin = "http://localhost:5173"
const from = `us_${"a".repeat(26)}` as UserId
const inviteId = `iv_${"b".repeat(26)}` as InviteId
const opener = `us_${"c".repeat(26)}` as UserId

type Opened = { from: UserId; inviteId: InviteId; opener: PlayerCard }
type OpenResult = Effect.Effect<void, RpcFailed | InviteClosed | InvalidTarget | InviteTaken>

/** The Worker's routes over a User namespace whose `openInvite` is the test's. Every other call is not used. */
const setup = (open: (opened: Opened, attempt: number) => OpenResult) => {
	const opens: Array<Opened> = []
	const never = Effect.die("not used")
	const users = Layer.succeed(UserNs, {
		fetch: () => never,
		claim: () => never,
		unclaim: () => never,
		notifyMatch: () => never,
		moveRoom: () => never,
		release: () => never,
		setProfile: () => never,
		deliverInvite: () => never,
		acceptInvite: () => never,
		declineInvite: () => never,
		closeInvite: () => never,
		checkClosable: () => never,
		friendsChanged: () => never,
		presence: () => never,
		closeAccount: () => never,
		openInvite: (userId, id, opener) =>
			Effect.suspend(() => {
				opens.push({ from: userId, inviteId: id, opener })
				return open({ from: userId, inviteId: id, opener }, opens.length)
			}),
	})
	const db = memoryDb()
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: false,
		appOrigin: `${origin},https://damdaman.example`,
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
				fakeRoomNs().layer,
				users,
				fakeSocketLimiter().layer,
				fakeSearchLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const signIn = async () => {
		const response = await handler(
			new Request("http://localhost/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "Budi" }),
			}),
		)
		const { userId } = (await response.json()) as { userId: UserId }
		return { userId, cookie: response.headers.get("set-cookie")!.split(";")[0]! }
	}
	const post = (
		headers: Record<string, string>,
		body: string = JSON.stringify({ from, inviteId }),
	) =>
		handler(
			new Request("http://localhost/api/invites/open", {
				method: "POST",
				headers: { "content-type": "application/json", ...headers },
				body,
			}),
		)
	return { opens, signIn, post }
}

describe("POST /api/invites/open", () => {
	test("204, and the User is asked with the session's user as the opener and its card from D1", async () => {
		const app = setup(() => Effect.void)
		const { userId, cookie } = await app.signIn()
		const response = await app.post({ origin, cookie })
		expect(response.status).toBe(204)
		expect(app.opens).toEqual([
			{
				from,
				inviteId,
				opener: { userId, name: "Budi", avatarUrl: null, connected: true },
			},
		])
	})

	test("403 for another origin and for none, and the User is never called", async () => {
		const app = setup(() => Effect.void)
		const { cookie } = await app.signIn()
		const evil = await app.post({ origin: "https://evil.example", cookie })
		expect(evil.status).toBe(403)
		expect(await evil.json()).toEqual(bodyOf(Api.BadOrigin, new Api.BadOrigin()))
		expect((await app.post({ cookie })).status).toBe(403)
		expect(app.opens).toHaveLength(0)
	})

	test("401 with no cookie, a malformed token and an unknown token, and the User is never called", async () => {
		const app = setup(() => Effect.void)
		const response = await app.post({ origin })
		expect(response.status).toBe(401)
		expect(await response.json()).toEqual(bodyOf(Api.NotSignedIn, new Api.NotSignedIn()))
		expect((await app.post({ origin, cookie: "session=nope" })).status).toBe(401)
		expect((await app.post({ origin, cookie: `session=${"A".repeat(43)}` })).status).toBe(401)
		// The session is checked before the Origin, so a request with neither is 401.
		expect((await app.post({ origin: "https://evil.example" })).status).toBe(401)
		expect(app.opens).toHaveLength(0)
	})

	test("400 for a body that is not an OpenInvite, and the User is never called", async () => {
		const app = setup(() => Effect.void)
		const { cookie } = await app.signIn()
		const bad: ReadonlyArray<string> = [
			"not json",
			...[
				{},
				{ from },
				{ from, inviteId: "iv_short" },
				{ from: inviteId, inviteId },
				{ from, inviteId: from },
			].map((body) => JSON.stringify(body)),
		]
		for (const body of bad) {
			const response = await app.post({ origin, cookie }, body)
			expect(response.status).toBe(400)
			// A malformed link is not a self-invite: the client tells them apart by the body.
			expect(await response.text()).not.toContain("InvalidTarget")
		}
		expect(Schema.is(OpenInvite)({ from, inviteId })).toBe(true)
		expect(app.opens).toHaveLength(0)
	})

	for (const reason of [
		"expired",
		"cancelled",
		"declined",
		"busy",
		"accepted_elsewhere",
	] as const satisfies ReadonlyArray<InviteClosedReason>) {
		test(`InviteClosed with ${reason} is 404 with the reason in the body`, async () => {
			const app = setup(() => new InviteClosed({ inviteId, reason }))
			const { cookie } = await app.signIn()
			const response = await app.post({ origin, cookie })
			expect(response.status).toBe(404)
			expect(await response.json()).toEqual(
				bodyOf(Api.InviteClosed, new Api.InviteClosed({ reason })),
			)
			expect(app.opens).toHaveLength(1)
		})
	}

	test("InvalidTarget is 400 and InviteTaken is 409, and neither is retried", async () => {
		const target = setup(() => new InvalidTarget({ userId: from }))
		const taken = setup(() => new InviteTaken({ inviteId }))
		const one = await target.signIn()
		const two = await taken.signIn()
		const invalid = await target.post({ origin, cookie: one.cookie })
		expect(invalid.status).toBe(400)
		expect(await invalid.json()).toEqual(bodyOf(Api.InvalidTarget, new Api.InvalidTarget()))
		const conflict = await taken.post({ origin, cookie: two.cookie })
		expect(conflict.status).toBe(409)
		expect(await conflict.json()).toEqual(bodyOf(Api.InviteTaken, new Api.InviteTaken()))
		expect(target.opens).toHaveLength(1)
		expect(taken.opens).toHaveLength(1)
	})

	test("a delivery failure that the inviter reports is 503 at once, with no retry", async () => {
		const relayed = setup(() => new RpcFailed({ target: opener, message: "no answer" }))
		const { cookie } = await relayed.signIn()
		const response = await relayed.post({ origin, cookie })
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.UserUnavailable, new Api.UserUnavailable()))
		expect(relayed.opens).toHaveLength(1)
	})

	test("RpcFailed from the call to the inviter is tried twice more, then answers 503", async () => {
		const flaky = setup((_opened, attempt) =>
			attempt <= 2 ? new RpcFailed({ target: from, message: "no answer" }) : Effect.void,
		)
		const one = await flaky.signIn()
		expect((await flaky.post({ origin, cookie: one.cookie })).status).toBe(204)
		expect(flaky.opens).toHaveLength(3)

		const down = setup(() => new RpcFailed({ target: from, message: "no answer" }))
		const two = await down.signIn()
		const response = await down.post({ origin, cookie: two.cookie })
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.UserUnavailable, new Api.UserUnavailable()))
		expect(down.opens).toHaveLength(3)
	})
})
