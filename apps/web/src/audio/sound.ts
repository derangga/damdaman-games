import { readStoredSettings, settingAtom } from "../settings/settings"
import { playSound } from "./engine"

/** "Mute everything" from Settings. Off by default. */
export const mutedAtom = settingAtom("muted")
/** Sound effects volume, 0 to 1, default 0.8. */
export const effectsVolumeAtom = settingAtom("effectsVolume")
/** Music volume, 0 to 1, default 0.4. No music plays yet: this only sets the music gain. */
export const musicVolumeAtom = settingAtom("musicVolume")

/**
 * The invite sound, unless muted. Pass `registry.get(mutedAtom)` as `muted`: the atom still holds the switch when storage
 * refuses the write. Without it the persisted flag decides. Never throws: no AudioContext, or a browser that blocks sound
 * before a tap, does nothing.
 */
export const playInviteSound = (muted: boolean = readStoredSettings().muted): void => {
	if (!muted) {
		playSound("invite")
	}
}
