import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { THEME_IDS } from "@damdaman/renderer"
import { AtomRegistry } from "effect/reactivity"
import { effectsVolumeAtom, musicVolumeAtom, mutedAtom } from "../src/audio/sound"
import {
	DEFAULT_SETTINGS,
	LEGACY_MUTED_KEY,
	SETTINGS_KEY,
	pickTheme,
	readSettings,
	settingsAtom,
} from "../src/settings/settings"
import type { Settings } from "../src/settings/settings"

const saved = (text: string | null) =>
	readSettings({ getItem: (key) => (key === SETTINGS_KEY ? text : null) })

const chosen: Settings = {
	theme: "teak",
	randomTheme: true,
	stoneStyle: "paper",
	effectsVolume: 0.25,
	musicVolume: 0,
	muted: true,
	inviteNotifications: false,
	tutorial: "done",
}

describe("readSettings", () => {
	test("nothing saved gives the defaults", () => {
		expect(saved(null)).toEqual(DEFAULT_SETTINGS)
		expect(DEFAULT_SETTINGS).toEqual({
			theme: "toy",
			randomTheme: false,
			stoneStyle: "glossy",
			effectsVolume: 0.8,
			musicVolume: 0.4,
			muted: false,
			inviteNotifications: true,
			tutorial: "unseen",
		})
	})

	test("saved settings come back as they were", () => {
		expect(saved(JSON.stringify(chosen))).toEqual(chosen)
	})

	test.each(["{", "", "[]", "5", "null", '"toy"', "undefined"])(
		"text that is not a settings object (%p) gives the defaults",
		(text) => {
			expect(saved(text)).toEqual(DEFAULT_SETTINGS)
		},
	)

	test("a field that is missing, of the wrong type, out of range or unknown takes its own default", () => {
		const text = JSON.stringify({
			theme: "marble", // unknown theme
			randomTheme: "yes", // wrong type
			stoneStyle: "paper", // fine, kept
			effectsVolume: 1.5, // out of range
			musicVolume: -0.1, // out of range
			// muted is missing
		})
		expect(saved(text)).toEqual({ ...DEFAULT_SETTINGS, stoneStyle: "paper" })
	})

	test("a number that is not a volume takes the default", () => {
		for (const effectsVolume of ["0.5", null, [0.5], { value: 0.5 }]) {
			expect(saved(JSON.stringify({ ...chosen, effectsVolume })).effectsVolume).toBe(0.8)
		}
	})

	test("the tutorial field defaults to unseen, keeps a saved value, and falls back on a bad one", () => {
		expect(saved(JSON.stringify({ ...chosen, tutorial: undefined })).tutorial).toBe("unseen")
		for (const tutorial of ["unseen", "done", "skipped"] as const) {
			expect(saved(JSON.stringify({ ...chosen, tutorial })).tutorial).toBe(tutorial)
		}
		for (const tutorial of ["finished", 1, null, true]) {
			expect(saved(JSON.stringify({ ...chosen, tutorial })).tutorial).toBe("unseen")
		}
	})

	test("an extra key is dropped", () => {
		expect(saved(JSON.stringify({ ...chosen, volume: 11 }))).toEqual(chosen)
	})

	test("with nothing saved, the old mute switch is kept", () => {
		const storage = (muted: string | null) => ({
			getItem: (key: string) => (key === LEGACY_MUTED_KEY ? muted : null),
		})
		expect(readSettings(storage("true")).muted).toBe(true)
		expect(readSettings(storage("false")).muted).toBe(false)
		expect(readSettings(storage("1")).muted).toBe(false)
		expect(readSettings(storage(null))).toEqual(DEFAULT_SETTINGS)
	})

	test("saved settings win over the old mute switch", () => {
		const storage = {
			getItem: (key: string) =>
				key === SETTINGS_KEY ? JSON.stringify({ ...chosen, muted: false }) : "true",
		}
		expect(readSettings(storage).muted).toBe(false)
	})
})

describe("settingsAtom", () => {
	const storage = new Map<string, string>()
	beforeEach(() => {
		storage.clear()
		;(globalThis as Record<string, unknown>).localStorage = {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => void storage.set(key, value),
		}
	})
	afterEach(() => {
		delete (globalThis as Record<string, unknown>).localStorage
	})

	test("a change is written at once and survives a reload", () => {
		const registry = AtomRegistry.make()
		expect(registry.get(settingsAtom)).toEqual(DEFAULT_SETTINGS)
		registry.set(settingsAtom, chosen)
		expect(JSON.parse(storage.get(SETTINGS_KEY) ?? "null")).toEqual(chosen)
		// A fresh registry is a reload: it reads what the first one saved.
		expect(AtomRegistry.make().get(settingsAtom)).toEqual(chosen)
	})

	test("the audio atoms read from and write through to the settings", () => {
		storage.set(SETTINGS_KEY, JSON.stringify(chosen))
		const registry = AtomRegistry.make()
		expect(registry.get(mutedAtom)).toBe(true)
		expect(registry.get(effectsVolumeAtom)).toBe(0.25)
		expect(registry.get(musicVolumeAtom)).toBe(0)
		registry.set(effectsVolumeAtom, 0.6)
		registry.set(mutedAtom, false)
		expect(registry.get(settingsAtom)).toEqual({ ...chosen, effectsVolume: 0.6, muted: false })
		expect(AtomRegistry.make().get(settingsAtom)).toEqual({
			...chosen,
			effectsVolume: 0.6,
			muted: false,
		})
	})

	test("a change to the settings reaches the audio atoms", () => {
		const registry = AtomRegistry.make()
		registry.set(settingsAtom, { ...DEFAULT_SETTINGS, musicVolume: 0.9 })
		expect(registry.get(musicVolumeAtom)).toBe(0.9)
	})

	test("the old mute switch is migrated, and the next change saves everything", () => {
		storage.set(LEGACY_MUTED_KEY, "true")
		const registry = AtomRegistry.make()
		expect(registry.get(mutedAtom)).toBe(true)
		registry.set(effectsVolumeAtom, 0.5)
		expect(JSON.parse(storage.get(SETTINGS_KEY) ?? "null")).toEqual({
			...DEFAULT_SETTINGS,
			muted: true,
			effectsVolume: 0.5,
		})
	})

	test("corrupt storage loads the defaults and the next change repairs it", () => {
		storage.set(SETTINGS_KEY, "{not json")
		const registry = AtomRegistry.make()
		expect(registry.get(settingsAtom)).toEqual(DEFAULT_SETTINGS)
		registry.set(mutedAtom, true)
		expect(AtomRegistry.make().get(settingsAtom)).toEqual({ ...DEFAULT_SETTINGS, muted: true })
	})

	test("storage that throws on read gives the defaults", () => {
		;(globalThis as Record<string, unknown>).localStorage = {
			getItem: () => {
				throw new Error("SecurityError")
			},
		}
		expect(AtomRegistry.make().get(settingsAtom)).toEqual(DEFAULT_SETTINGS)
	})

	test("no localStorage at all gives the defaults", () => {
		delete (globalThis as Record<string, unknown>).localStorage
		expect(AtomRegistry.make().get(settingsAtom)).toEqual(DEFAULT_SETTINGS)
	})

	test("storage that throws on write keeps the choice for the session", () => {
		;(globalThis as Record<string, unknown>).localStorage = {
			getItem: () => null,
			setItem: () => {
				throw new Error("QuotaExceededError")
			},
		}
		const registry = AtomRegistry.make()
		registry.set(settingsAtom, chosen)
		expect(registry.get(settingsAtom)).toEqual(chosen)
		registry.set(effectsVolumeAtom, 0.1)
		expect(registry.get(settingsAtom)).toEqual({ ...chosen, effectsVolume: 0.1 })
	})
})

describe("pickTheme", () => {
	test("the chosen theme, whatever the dice say, when random is off", () => {
		expect(pickTheme({ theme: "sand", randomTheme: false }, () => 0)).toBe("sand")
	})

	test("random on draws one of the six, by the dice", () => {
		const settings = { theme: "toy", randomTheme: true } as const
		expect(pickTheme(settings, () => 0)).toBe("toy")
		expect(pickTheme(settings, () => 0.2)).toBe("kite")
		expect(pickTheme(settings, () => 0.999)).toBe("terrazzo")
		// A draw of exactly 1 never comes from Math.random, but must still land on a theme.
		expect(THEME_IDS).toContain(pickTheme(settings, () => 1))
	})

	test("random on can reach every theme, and draws once per call", () => {
		const settings = { theme: "toy", randomTheme: true } as const
		const seen = new Set(
			THEME_IDS.map((_, i) => pickTheme(settings, () => (i + 0.5) / THEME_IDS.length)),
		)
		expect(seen.size).toBe(THEME_IDS.length)
		let draws = 0
		pickTheme(settings, () => {
			draws++
			return 0.5
		})
		expect(draws).toBe(1)
	})
})
