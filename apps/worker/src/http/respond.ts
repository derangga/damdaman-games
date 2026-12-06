import { Effect, Predicate } from "effect"
import * as HttpServerResponse from "effect/http/HttpServerResponse"

export const failed = (status: number, error: string) =>
	HttpServerResponse.jsonUnsafe({ error }, { status })

export const onlyD1 = Predicate.isTagged("D1Failed")

/** The answer when something behind the Worker is down. The cause is logged, and the client only gets `name`. */
export const unavailable =
	(status: number, name: string) => (cause: { readonly message: string }) =>
		Effect.logError(name, cause).pipe(Effect.as(failed(status, name)))
