import { InviteId, RoomId, SessionToken, UserId } from "@damdaman/protocol"
import { Effect } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as Base64Url from "effect/encoding/Base64Url"

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567"

// RFC 4648 base32, lowercase, no padding. 16 bytes are 128 bits, which is 26 characters.
export const base32 = (bytes: Uint8Array): string => {
	let out = ""
	let buffer = 0
	let bits = 0
	for (const byte of bytes) {
		buffer = (buffer << 8) | byte
		bits += 8
		while (bits >= 5) {
			out += ALPHABET[(buffer >>> (bits - 5)) & 31]
			bits -= 5
		}
		buffer &= (1 << bits) - 1
	}
	return bits > 0 ? out + ALPHABET[(buffer << (5 - bits)) & 31] : out
}

/** `us_` and 16 random bytes. The Room and the Matchmaker reuse this shape for their own prefixes. */
export const newUserId = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	return UserId.make(`us_${base32(yield* random.randomBytes(16))}`)
})

/** `rm_` and 16 random bytes: the Room's name. */
export const newRoomId = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	return RoomId.make(`rm_${base32(yield* random.randomBytes(16))}`)
})

/**
 * The room a rematch of `roomId` moves to: `rm_` and the first 16 bytes of SHA-256 of the old id. The same old room
 * always gives the same new id, so a retried or racing rematch finds the room it already made and the Room needs
 * nowhere to keep the id.
 */
export const rematchRoomId = Effect.fn("ids.rematchRoomId")(function* (roomId: RoomId) {
	const digest = yield* Digest.Digest
	const bytes = yield* digest.digest(Digest.sha256, new TextEncoder().encode(`rematch:${roomId}`))
	return RoomId.make(`rm_${base32(bytes.slice(0, 16))}`)
})

/** `iv_` and 16 random bytes: an invite link's id. */
export const newInviteId = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	return InviteId.make(`iv_${base32(yield* random.randomBytes(16))}`)
})

/** Draws the seat that moves first. */
export const randomSeat = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	const [byte] = yield* random.randomBytes(1)
	return (byte ?? 0) % 2 === 0 ? ("A" as const) : ("B" as const)
})

/** 32 random bytes in base64url. The cookie holds this; D1 holds only its hash. */
export const newSessionToken = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	return SessionToken.make(Base64Url.encode(yield* random.randomBytes(32)))
})

/** SHA-256 of the token as lowercase hex: the `sessions.token_hash` key. */
export const hashToken = Effect.fnUntraced(function* (token: SessionToken) {
	const digest = yield* Digest.Digest
	return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(token))
})
