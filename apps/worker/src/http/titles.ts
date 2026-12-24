import { Api } from "@damdaman/protocol"
import type { ComputerLevel, Title } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { copyProfile } from "../domain/oauth.ts"
import { loadTitles, unlockComputer, wearTitle } from "../domain/titles.ts"
import { onlyD1, unavailableAs } from "./respond.ts"
import { writer } from "./socket.ts"

const d1Failed = unavailableAs("D1Failed", Api.D1Failed)
const badOrigin = () => Effect.fail(new Api.BadOrigin())

const list = Effect.fn("http.titles")(
	function* () {
		return yield* loadTitles((yield* Api.CurrentSession).userId)
	},
	(effect) =>
		effect.pipe(Effect.retry({ times: 1, while: onlyD1 }), Effect.catchTag("D1Failed", d1Failed)),
)

const beatComputer = (appOrigin: string) =>
	Effect.fn("http.beatComputer")(
		function* (level: ComputerLevel) {
			return { unlocked: yield* unlockComputer(yield* writer(appOrigin), level) }
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({ BadOrigin: badOrigin, D1Failed: d1Failed }),
			),
	)

const wear = (appOrigin: string) =>
	Effect.fn("http.wearTitle")(
		function* (title: Title | null) {
			const userId = yield* writer(appOrigin)
			yield* wearTitle(userId, title)
			// Opponents and invites read the User object's copy.
			yield* copyProfile(userId)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: badOrigin,
					TitleLocked: () => Effect.fail(new Api.TitleLocked()),
					D1Failed: d1Failed,
				}),
			),
	)

export const titlesGroup = (appOrigin: string) =>
	HttpApiBuilder.group(Api.DamdamanApi, "titles", (handlers) =>
		handlers
			.handle("list", list)
			.handle("beatComputer", ({ payload }) => beatComputer(appOrigin)(payload.level))
			.handle("wear", ({ payload }) => wear(appOrigin)(payload.title)),
	)
