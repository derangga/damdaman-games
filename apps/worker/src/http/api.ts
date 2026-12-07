import { Api } from "@damdaman/protocol"
import { Context, Effect, Layer } from "effect"
import { Digest } from "effect/crypto"
import { Db } from "../services/db.ts"
import { authenticateSession } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"
import { onlyD1, unavailableAs } from "./respond.ts"

/**
 * `Api.Session`: the session cookie of the request, or `NotSignedIn`. It runs before the payload and the query are
 * decoded, so a request with no session never reaches the decoder.
 *
 * A middleware may require nothing, so the session lookup takes `Db` and `Digest` from the request's own context,
 * where `HttpRouter.provideRequest` put them. A route built without them dies on the first request.
 */
export const layerSession = (cookie: SessionCookie) =>
	Layer.succeed(
		Api.Session,
		Api.Session.of((effect) =>
			Effect.withFiber((fiber) =>
				authenticateSession(cookie).pipe(
					Effect.provideService(Db, Context.getUnsafe(fiber.context, Db)),
					Effect.provideService(Digest.Digest, Context.getUnsafe(fiber.context, Digest.Digest)),
					Effect.retry({ times: 1, while: onlyD1 }),
					Effect.catchTags({
						NotSignedIn: () => Effect.fail(new Api.NotSignedIn()),
						D1Failed: unavailableAs("D1Failed", Api.D1Failed),
					}),
					Effect.flatMap((session) => Effect.provideService(effect, Api.CurrentSession, session)),
				),
			),
		),
	)
