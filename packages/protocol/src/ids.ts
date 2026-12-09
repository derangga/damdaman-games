import type { PointId as EnginePointId } from "@damdaman/engine"
import { Schema } from "effect"

// 16 random bytes in lowercase base32 (RFC 4648 alphabet, no padding) is 26 characters.
const prefixed = (prefix: string) =>
	Schema.String.check(Schema.isPattern(new RegExp(`^${prefix}[a-z2-7]{26}$`)))

export const UserId = prefixed("us_").pipe(Schema.brand("UserId"))
export type UserId = typeof UserId.Type

export const RoomId = prefixed("rm_").pipe(Schema.brand("RoomId"))
export type RoomId = typeof RoomId.Type

export const InviteId = prefixed("iv_").pipe(Schema.brand("InviteId"))
export type InviteId = typeof InviteId.Type

/** 32 random bytes in base64url, no padding: 43 characters. The Worker stores only its SHA-256 hash. */
export const SessionToken = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)).pipe(
	Schema.brand("SessionToken"),
)
export type SessionToken = typeof SessionToken.Type

/**
 * `"x,y"` with x from 0 to 4 and y from 0 to 8. The type is the engine's own `PointId`, so decoded values go straight
 * to the engine. Whether the point exists for the match mode is the engine's call, not the schema's.
 */
export const PointId = Schema.String.check(Schema.isPattern(/^[0-4],[0-8]$/)).pipe(
	Schema.refine((_s): _s is EnginePointId => true),
)
export type PointId = typeof PointId.Type

export const Seat = Schema.Literals(["A", "B"])
export type Seat = typeof Seat.Type

/** Starts at 0 and goes up by 1 with each state change. */
export const Seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export type Seq = typeof Seq.Type

/**
 * The name friends search for: 3 to 20 lowercase letters, digits or underscores. The one validator: the Worker's
 * generator, `PATCH /api/me/username` and the Settings field all use it.
 */
export const Username = Schema.String.check(Schema.isPattern(/^[a-z0-9_]{3,20}$/))
export type Username = typeof Username.Type
