import { THEME_IDS } from "@damdaman/renderer"
import type { BoardTheme, StoneStyle } from "@damdaman/renderer"
import { Effect, Option, Schema, Struct, pipe } from "effect"
import { Atom } from "effect/reactivity"
import { DEFAULT_LEVELS } from "../audio/engine"

export const SETTINGS_KEY = "damdaman:settings"
/** The old build's mute switch, read only while there are no saved settings. */
export const LEGACY_MUTED_KEY = "damdaman:muted"

const Volume = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

type Spec<A> = { readonly schema: Schema.Codec<A>; readonly fallback: A }
const spec = <A>(schema: Schema.Codec<A>, fallback: A): Spec<A> => ({ schema, fallback })

const specs = {
	theme: spec(Schema.Literals(THEME_IDS), "toy"),
	randomTheme: spec(Schema.Boolean, false),
	stoneStyle: spec(
		Schema.Literals(["glossy", "paper", "random"] as const satisfies ReadonlyArray<StoneStyle>),
		"glossy",
	),
	effectsVolume: spec(Volume, DEFAULT_LEVELS.effects),
	musicVolume: spec(Volume, DEFAULT_LEVELS.music),
	muted: spec(Schema.Boolean, DEFAULT_LEVELS.muted),
	inviteNotifications: spec(Schema.Boolean, true),
	tutorial: spec(Schema.Literals(["unseen", "done", "skipped"]), "unseen"),
}

interface ToSchema extends Struct.Lambda {
	<A>(self: Spec<A>): Schema.Codec<A>
	readonly "~lambda.out": this["~lambda.in"] extends Spec<infer A> ? Schema.Codec<A> : never
}
/** A field that is missing or does not decode takes its default, so one bad value never costs the player the others. */
const lenient = Struct.lambda<ToSchema>(({ schema, fallback }) =>
	pipe(
		schema,
		Schema.catchDecoding<Schema.Codec<typeof fallback>>(() => Effect.succeedSome(fallback)),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(fallback)),
	),
)
interface FallbackOf extends Struct.Lambda {
	<A>(self: Spec<A>): A
	readonly "~lambda.out": this["~lambda.in"] extends Spec<infer A> ? A : never
}

export const Settings = Schema.Struct(
	Struct.map(
		specs,
		Struct.lambda<ToSchema>((it) => it.schema),
	),
)
export type Settings = typeof Settings.Type

export const DEFAULT_SETTINGS: Settings = Struct.map(
	specs,
	Struct.lambda<FallbackOf>((it) => it.fallback),
)

const decodeSaved = Schema.decodeOption(
	Schema.fromJsonString(Schema.Struct(Struct.map(specs, lenient))),
)

export const readSettings = (storage: Pick<Storage, "getItem">): Settings => {
	const raw = storage.getItem(SETTINGS_KEY)
	if (raw === null) {
		return { ...DEFAULT_SETTINGS, muted: storage.getItem(LEGACY_MUTED_KEY) === "true" }
	}
	return Option.getOrElse(decodeSaved(raw), () => DEFAULT_SETTINGS)
}

export const readStoredSettings = (): Settings => {
	try {
		return readSettings(localStorage)
	} catch {
		return DEFAULT_SETTINGS
	}
}

export const settingsAtom = Atom.keepAlive(
	Atom.writable(readStoredSettings, (ctx, value: Settings) => {
		try {
			localStorage.setItem(SETTINGS_KEY, JSON.stringify(value))
		} catch {
			// Private mode can refuse storage. The choice then lasts until the page closes.
		}
		ctx.setSelf(value)
	}),
)

export const settingAtom = <K extends keyof Settings>(key: K) =>
	Atom.writable(
		(get) => get(settingsAtom)[key],
		(ctx, value: Settings[K]) => ctx.set(settingsAtom, { ...ctx.get(settingsAtom), [key]: value }),
	)

export const pickTheme = (
	settings: Pick<Settings, "theme" | "randomTheme">,
	random: () => number = Math.random,
): BoardTheme =>
	settings.randomTheme
		? (THEME_IDS[Math.floor(random() * THEME_IDS.length)] ?? settings.theme)
		: settings.theme
