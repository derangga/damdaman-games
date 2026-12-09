import { describe, expect, test } from "bun:test"
import { presetRules } from "@damdaman/engine"
import { Api, RoomId } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { Layer, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { budi, fakeRoomNs } from "./room-fakes.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"
import { bodyOf } from "./wire.ts"

const setup = (failRooms = 0, failDb = 0) => {
	const db = memoryDb({ failFirst: failDb })
	const rooms = fakeRoomNs({ failFirst: failRooms })
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: false,
		appOrigin: "http://localhost:5173",
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
				rooms.layer,
				fakeUserNs().layer,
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
				body: JSON.stringify({ name: "alice" }),
			}),
		)
		const { userId } = (await response.json()) as { userId: string }
		return { userId, cookie: response.headers.get("set-cookie")!.split(";")[0]! }
	}
	const start = (body: string, cookie?: string) =>
		handler(
			new Request("http://localhost/api/dev/match", {
				method: "POST",
				headers: cookie
					? { "content-type": "application/json", cookie }
					: { "content-type": "application/json" },
				body,
			}),
		)
	return { rooms, signIn, start }
}

describe("POST /api/dev/match", () => {
	test("401 without a session, before the body is looked at", async () => {
		const app = setup()
		expect((await app.start("nope")).status).toBe(401)
		expect((await app.start(JSON.stringify({ opponent: budi }), "session=nope")).status).toBe(401)
		expect(app.rooms.inits).toHaveLength(0)
	})

	test("400 for a body with no valid opponent", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		for (const body of ["nope", "{}", JSON.stringify({ opponent: "us_short" })]) {
			expect((await app.start(body, cookie)).status).toBe(400)
		}
		expect(app.rooms.inits).toHaveLength(0)
	})

	test("sets up a klasik 16 room with the caller on seat A, and answers its id", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn()
		const response = await app.start(JSON.stringify({ opponent: budi }), cookie)
		expect(response.status).toBe(200)
		const { roomId } = (await response.json()) as { roomId: RoomId }
		expect(Schema.is(RoomId)(roomId)).toBe(true)
		expect(app.rooms.inits).toEqual([
			{
				roomId,
				setup: { rules: presetRules("klasik", 16), preset: "klasik" },
				seats: { A: userId as UserId, B: budi },
				firstSeat: "A",
			},
		])
	})

	test("each call makes a new room", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		const body = JSON.stringify({ opponent: budi })
		const first = (await (await app.start(body, cookie)).json()) as { roomId: string }
		const second = (await (await app.start(body, cookie)).json()) as { roomId: string }
		expect(first.roomId).not.toBe(second.roomId)
	})

	test("retries a failed call to the Room twice, then answers 502", async () => {
		const flaky = setup(2)
		const ok = await flaky.start(JSON.stringify({ opponent: budi }), (await flaky.signIn()).cookie)
		expect(ok.status).toBe(200)
		expect(flaky.rooms.inits).toHaveLength(3)

		const down = setup(3)
		const response = await down.start(
			JSON.stringify({ opponent: budi }),
			(await down.signIn()).cookie,
		)
		expect(response.status).toBe(502)
		expect(await response.json()).toEqual(bodyOf(Api.RoomUnavailable, new Api.RoomUnavailable()))
		expect(down.rooms.inits).toHaveLength(3)
	})
})
