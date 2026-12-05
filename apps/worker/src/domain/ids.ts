import { RoomId, SessionToken, UserId } from "@damdaman/protocol"
import { Effect, Schema } from "effect"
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
	return Schema.decodeUnknownSync(UserId)(`us_${base32(yield* random.randomBytes(16))}`)
})

/** `rm_` and 16 random bytes: the Room's name. */
export const newRoomId = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	return Schema.decodeUnknownSync(RoomId)(`rm_${base32(yield* random.randomBytes(16))}`)
})

/** 32 random bytes in base64url. The cookie holds this; D1 holds only its hash. */
export const newSessionToken = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	return Schema.decodeUnknownSync(SessionToken)(Base64Url.encode(yield* random.randomBytes(32)))
})

/** SHA-256 of the token as lowercase hex: the `sessions.token_hash` key. */
export const hashToken = (token: SessionToken) =>
	Effect.gen(function* () {
		const digest = yield* Digest.Digest
		return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(token))
	})
