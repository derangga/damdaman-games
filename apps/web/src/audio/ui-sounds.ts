import { playSound } from "./engine"
import type { Play } from "./engine"
import type { SoundName } from "./sounds"

export type Hit = { checkbox: boolean; checked: boolean; classes: ReadonlyArray<string> }

const OWN_SOUND = new Set(["gb-play", "gb-sun"])
const BACK = new Set(["settings-back", "reading-back"])

export const soundFor = ({ checkbox, checked, classes }: Hit): SoundName | null => {
	if (classes.some((name) => OWN_SOUND.has(name))) {
		return null
	}
	if (checkbox) {
		return checked ? "on" : "off"
	}
	if (classes.includes("shell-tab")) {
		return "nav"
	}
	return classes.some((name) => BACK.has(name)) ? "back" : "tap"
}

const elementOf = (target: EventTarget | null): Element | null =>
	// oxlint-disable-next-line @nkzw/no-instanceof
	target instanceof Element ? target : null

const TARGETS = "a[href], button, input[type=checkbox], input[type=radio], input[type=range]"

/** `silent` holds the paths of the screens with no menu sounds: the sign-in page and the games. */
export const installUiSounds = (silent: ReadonlySet<string>, play: Play = playSound) => {
	const onClick = (event: MouseEvent) => {
		const el = silent.has(window.location.pathname)
			? null
			: elementOf(event.target)?.closest(TARGETS)
		if (!el) {
			return
		}
		const name = soundFor({
			checkbox: el.matches("input[type=checkbox]"),
			checked: el.matches(":checked"),
			classes: [...el.classList],
		})
		if (name) {
			play(name)
		}
	}
	document.addEventListener("click", onClick, { capture: true })
	return () => document.removeEventListener("click", onClick, { capture: true })
}
