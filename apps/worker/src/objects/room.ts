import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Effect from "effect/Effect"

export class Room extends Cloudflare.DurableObject<Room, Cloudflare.DurableObjectShape>()("Room") {}

// Placeholder: the Room is declared and SQLite-backed, with no behaviour yet.
export default Room.make(Effect.succeed(Effect.succeed({})))
