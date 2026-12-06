import type { Mode, Seat } from "@damdaman/engine"
import { MS, plan } from "@damdaman/renderer"
import type { AtomRegistry } from "effect/reactivity"
import { localAtom, serverAtom } from "../match/store"
import type { AnimStep } from "../match/types"
import type { Play } from "./engine"
import { playSound } from "./engine"
import { panOf } from "./pan"
import { semitones, vary } from "./pitch"
import type { SoundName } from "./sounds"

/** One sound of a step. `at` is milliseconds from the start of the step's animation. */
export type Cue = { name: SoundName; at: number; pan: number; rate: number; vary: boolean }

/** A DAM claim pops its stones all at once on the plan, so the pops are spread to stay separate sounds, after the call. */
const POP_GAP = 60

/**
 * The sounds of one step, timed from the renderer's own plan so they follow the stones. A slide plays at its start, a
 * hop plays Capture at its halfway point one semitone higher than the hop before, the mover's Land comes when it
 * settles, and King after it. A claim plays DAM, then a Pop per removed stone. Reduced motion changes the timing, not the sounds:
 * a fade that jumps a stone counts as a capture and any other fade as a slide.
 */
export const cuesForStep = (
	step: AnimStep,
	{ reduced, mode, bottom }: { reduced: boolean; mode: Mode; bottom: Seat },
): Array<Cue> => {
	if (step.kind === "dam") {
		const pops = plan({ path: [], captured: step.points }, reduced).leaves.map((leave, i): Cue => ({
			name: "pop",
			at: leave.start + (i + 1) * POP_GAP,
			pan: panOf(mode, bottom, leave.point),
			rate: 1,
			vary: true,
		}))
		return [{ name: "dam", at: 0, pan: 0, rate: 1, vary: false }, ...pops]
	}
	const { path, captured } = step
	const { segments, landAt } = plan({ path, captured }, reduced)
	// With reduced motion every edge is a fade, so the plan with motion says which edges jump.
	const kinds = plan({ path, captured }, false).segments.map((segment) => segment.kind)
	const cues: Array<Cue> = []
	let jumps = 0
	for (const [i, segment] of segments.entries()) {
		cues.push(
			kinds[i] === "hop"
				? {
						name: "capture",
						at: segment.start + segment.duration / 2,
						pan: panOf(mode, bottom, segment.from, segment.to),
						rate: semitones(jumps++),
						vary: false,
					}
				: {
						name: "slide",
						at: segment.start,
						pan: panOf(mode, bottom, segment.from),
						rate: 1,
						vary: true,
					},
		)
	}
	const last = segments.at(-1)
	if (last) {
		const lands = landAt ?? last.start + last.duration
		const pan = panOf(mode, bottom, last.to)
		cues.push({ name: "land", at: lands, pan, rate: 1, vary: true })
		if (step.promoted) {
			cues.push({
				name: "king",
				at: lands + (landAt === null ? MS.crossfade : MS.land),
				pan,
				rate: 1,
				vary: false,
			})
		}
	}
	return cues
}

/** Plays the cues on the audio clock, `at` seconds from now. `random` gives 0 to 1 for the pitch variation. */
export const playCues = (
	cues: ReadonlyArray<Cue>,
	play: Play,
	random: () => number = Math.random,
) => {
	for (const cue of cues) {
		play(cue.name, {
			pan: cue.pan,
			rate: cue.vary ? vary(cue.rate, random()) : cue.rate,
			at: cue.at / 1000,
		})
	}
}

/**
 * Plays each step's sounds when it reaches the head of the match's queue, which is when the board starts to animate it.
 * `reduced` and `bottom` are read for each step. Returns the unsubscribe.
 */
export const watchMatchSounds = (
	registry: AtomRegistry.AtomRegistry,
	options: { reduced: () => boolean; bottom: () => Seat; play?: Play; random?: () => number },
): (() => void) => {
	const { reduced, bottom, play = playSound, random } = options
	let seen = registry.get(localAtom).queue[0]
	return registry.subscribe(localAtom, ({ queue }) => {
		const head = queue[0]
		if (head === seen) {
			return
		}
		seen = head
		const mode = registry.get(serverAtom)?.setup.rules.mode
		if (head && mode) {
			playCues(cuesForStep(head, { reduced: reduced(), mode, bottom: bottom() }), play, random)
		}
	})
}
