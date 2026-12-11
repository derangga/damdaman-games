import { readStoredSettings, settingAtom } from "../settings/settings"
import { playSound } from "./engine"

export const mutedAtom = settingAtom("muted")
export const effectsVolumeAtom = settingAtom("effectsVolume")
export const musicVolumeAtom = settingAtom("musicVolume")

/** Pass the atom's value as `muted`: it still holds the switch when storage refuses the write. */
export const playInviteSound = (muted: boolean = readStoredSettings().muted): void => {
	if (!muted) {
		playSound("invite")
	}
}
