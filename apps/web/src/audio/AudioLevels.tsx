import { useAtomValue } from "@effect/atom-solid"
import { createEffect } from "solid-js"
import { setAudioLevels } from "./engine"
import { effectsVolumeAtom, musicVolumeAtom, mutedAtom } from "./sound"

export const AudioLevels = () => {
	const muted = useAtomValue(() => mutedAtom)
	const effects = useAtomValue(() => effectsVolumeAtom)
	const music = useAtomValue(() => musicVolumeAtom)
	createEffect(
		() => ({ muted: muted(), effects: effects(), music: music() }),
		(levels) => setAudioLevels(levels),
	)
	return null
}
