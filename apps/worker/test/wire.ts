import { Schema } from "effect"

/** What a wire error looks like as a JSON body: its encoded tagged struct, `{ "_tag": ..., ...fields }`, with no other field. */
export const bodyOf = <S extends Schema.Codec<unknown, unknown>>(schema: S, error: S["Type"]) =>
	Schema.encodeSync(schema)(error)
