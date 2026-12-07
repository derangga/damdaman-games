import { Schema } from "effect"
import english from "../messages/en.json"
import indonesian from "../messages/id.json"

/** A message is a text, or a list of plural variants whose `match` holds one text per case. */
const Message = Schema.Union([
	Schema.String,
	Schema.Array(Schema.Struct({ match: Schema.Record(Schema.String, Schema.String) })),
])
const MessageFile = Schema.Record(Schema.String, Message)
const parse = Schema.decodeUnknownSync(MessageFile)

/** A message file as `key: texts` (one text, or one per plural case), without the schema link. */
const messagesOf = (file: typeof MessageFile.Type): ReadonlyMap<string, ReadonlyArray<string>> =>
	new Map(
		Object.entries(file)
			.filter(([key]) => key !== "$schema")
			.map(([key, message]) => [
				key,
				Schema.is(Schema.String)(message)
					? [message]
					: message.flatMap((variants) => Object.values(variants.match)),
			]),
	)

export const en = messagesOf(parse(english))
export const id = messagesOf(parse(indonesian))
