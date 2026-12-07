import { Api } from "@damdaman/protocol"
import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"

// The derived client needs an absolute URL. Bun tests have no `location`.
const baseUrl = () => globalThis.location?.origin ?? "http://localhost"

type Client = HttpApiClient.ForApi<typeof Api.DamdamanApi>
type DevClient = HttpApiClient.ForApi<typeof Api.DevApi>

/**
 * Runs a call on the client derived from the HTTP contract. `build` must handle every error tag of its call, so the
 * Promise never rejects.
 */
export const runApi = <A>(build: (client: Client) => Effect.Effect<A>): Promise<A> =>
	Effect.runPromise(
		HttpApiClient.make(Api.DamdamanApi, { baseUrl: baseUrl() }).pipe(
			Effect.flatMap(build),
			Effect.provide(FetchHttpClient.layer),
		),
	)

/** `runApi` for the two local-dev calls, which live in their own contract. */
export const runDevApi = <A>(build: (client: DevClient) => Effect.Effect<A>): Promise<A> =>
	Effect.runPromise(
		HttpApiClient.make(Api.DevApi, { baseUrl: baseUrl() }).pipe(
			Effect.flatMap(build),
			Effect.provide(FetchHttpClient.layer),
		),
	)
