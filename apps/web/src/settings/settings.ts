import { THEME_IDS } from "@damdaman/renderer"
import type { BoardTheme, StoneStyle } from "@damdaman/renderer"
import { Effect, Option, Schema, Struct, pipe } from "effect"
import { Atom } from "effect/reactivity"
import { DEFAULT_LEVELS } from "../audio/engine"

/** The localStorage key of the settings. Its value is the JSON of a `Settings`. The language is kept apart, by Paraglide. */
export const SETTINGS_KEY = "damdaman:settings"
/** The key the mute switch used before `Settings` existed. Read once, when there are no saved settings yet. */
export const LEGACY_MUTED_KEY = "damdaman:muted"

/** Volumes are numbers from 0 to 1, the range the audio gains take. The screen shows them as percents. */
const Volume = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/** One setting: how it is checked and what it is when nothing valid is saved. The one place a setting is listed. */
type Spec<A> = { readonly schema: Schema.Codec<A>; readonly fallback: A }
const spec = <A>(schema: Schema.Codec<A>, fallback: A): Spec<A> => ({ schema, fallback })

const specs = {
	theme: spec(Schema.Literals(THEME_IDS), "toy"),
	/** Pick a theme at random for each match, instead of `theme`. */
	randomTheme: spec(Schema.Boolean, false),
	stoneStyle: spec(
		Schema.Literals(["glossy", "paper", "random"] as const satisfies ReadonlyArray<StoneStyle>),
		"glossy",
	),
	effectsVolume: spec(Volume, DEFAULT_LEVELS.effects),
	musicVolume: spec(Volume, DEFAULT_LEVELS.music),
	muted: spec(Schema.Boolean, DEFAULT_LEVELS.muted),
	/** Notify about invites while the tab is hidden. The browser's permission still decides whether one shows. */
	inviteNotifications: spec(Schema.Boolean, true),
	/** Whether the lobby still offers the tutorial. Finishing it sets `done`, skipping it `skipped`. */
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

/** What the player chose on this device. Nothing here goes over the network. */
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

/**
 * The saved settings. Anything unreadable gives the default for that field: a wrong type, an out-of-range number or an
 * unknown theme gives that field's default; text that is not a JSON object gives every default. With no saved settings,
 * a mute switch saved by the old build (`damdaman:muted`) is kept once.
 */
export const readSettings = (storage: Pick<Storage, "getItem">): Settings => {
	const raw = storage.getItem(SETTINGS_KEY)
	if (raw === null) {
		return { ...DEFAULT_SETTINGS, muted: storage.getItem(LEGACY_MUTED_KEY) === "true" }
	}
	return Option.getOrElse(decodeSaved(raw), () => DEFAULT_SETTINGS)
}

/** `readSettings` on this browser's localStorage. A browser that refuses storage (private mode) gives the defaults. */
export const readStoredSettings = (): Settings => {
	try {
		return readSettings(localStorage)
	} catch {
		return DEFAULT_SETTINGS
	}
}

/**
 * The settings, kept in localStorage at once on every write. A browser that refuses the write keeps the choice in
 * memory until the page closes.
 */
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

/** One setting as its own atom: it reads from `settingsAtom` and writes through to it. */
export const settingAtom = <K extends keyof Settings>(key: K) =>
	Atom.writable(
		(get) => get(settingsAtom)[key],
		(ctx, value: Settings[K]) => ctx.set(settingsAtom, { ...ctx.get(settingsAtom), [key]: value }),
	)

/** The theme a match is drawn in: the chosen one, or one drawn at random when `randomTheme` is on. */
export const pickTheme = (
	settings: Pick<Settings, "theme" | "randomTheme">,
	random: () => number = Math.random,
): BoardTheme =>
	settings.randomTheme
		? (THEME_IDS[Math.floor(random() * THEME_IDS.length)] ?? settings.theme)
		: settings.theme
