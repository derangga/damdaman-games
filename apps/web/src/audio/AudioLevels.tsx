import { useAtomValue } from "@effect/atom-react"
import { useEffect } from "react"
import { setAudioLevels } from "./engine"
import { effectsVolumeAtom, musicVolumeAtom, mutedAtom } from "./sound"

/** Keeps the audio graph's gains on the three settings. Renders nothing. */
export const AudioLevels = () => {
	const muted = useAtomValue(mutedAtom)
	const effects = useAtomValue(effectsVolumeAtom)
	const music = useAtomValue(musicVolumeAtom)
	useEffect(() => setAudioLevels({ muted, effects, music }), [muted, effects, music])
	return null
}
