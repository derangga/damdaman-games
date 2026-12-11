import { Effect, Predicate } from "effect"
import * as HttpServerResponse from "effect/http/HttpServerResponse"

export const failed = (status: number, error: string) =>
	HttpServerResponse.jsonUnsafe({ error }, { status })

export const onlyD1 = Predicate.isTagged("D1Failed")

/** The cause is only logged: the client gets `name` and no details. */
export const unavailable =
	(status: number, name: string) => (cause: { readonly message: string }) =>
		Effect.logError(name, cause).pipe(Effect.as(failed(status, name)))

/** `Wire` has no fields, so the cause cannot leak to the client. */
export const unavailableAs =
	<E>(name: string, Wire: new () => E) =>
	(cause: { readonly message: string }) =>
		Effect.logError(name, cause).pipe(Effect.andThen(Effect.fail(new Wire())))
