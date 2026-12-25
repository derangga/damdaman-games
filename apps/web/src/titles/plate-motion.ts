const OUT = "cubic-bezier(0.23, 1, 0.32, 1)"
const INOUT = "cubic-bezier(0.77, 0, 0.175, 1)"
const T = (v: string, offset: number, easing = "linear") => ({ transform: v, offset, easing })
const O = (v: number, offset: number, easing = "linear") => ({ opacity: v, offset, easing })
const D = (v: number, offset: number, easing = "linear") => ({
	strokeDashoffset: v,
	offset,
	easing,
})
const draw = (a: number, b: number) => [
	D(0, 0),
	D(0, 0.7),
	{ ...D(0, 0.7), strokeDashoffset: -100 },
	D(100, 0.701),
	D(100, a, OUT),
	D(0, b),
	D(0, 1),
]
const twinkle = [
	{ transform: "scale(1)", opacity: 1 },
	{ transform: "scale(0.6)", opacity: 0.35 },
	{ transform: "scale(1)", opacity: 1 },
]
type Move = readonly [frames: Array<Keyframe>, duration: number, delay?: number]

/** Keyed by an element's `data-m`. */
export const MOVES = {
	sheen: [
		[
			T("translateX(0) skewX(-20deg)", 0, INOUT),
			T("translateX(390px) skewX(-20deg)", 0.24),
			T("translateX(390px) skewX(-20deg)", 1),
		],
		5200,
	],
	peek: [
		[
			T("translateY(0)", 0),
			T("translateY(0)", 0.57, INOUT),
			T("translateY(-2.5px)", 0.61, INOUT),
			T("translateY(44px)", 0.66),
			T("translateY(44px)", 0.83, OUT),
			T("translateY(18px)", 0.865),
			T("translateY(18px)", 0.89, OUT),
			T("translateY(-1.5px)", 0.935, INOUT),
			T("translateY(0)", 0.96),
			T("translateY(0)", 1),
		],
		5600,
	],
	// The fingers let go after the head has started down, and are back before it comes up.
	hands: [
		[
			T("translateY(0)", 0),
			T("translateY(0)", 0.645, INOUT),
			T("translateY(8px)", 0.7),
			T("translateY(8px)", 0.8, OUT),
			T("translateY(0)", 0.84),
			T("translateY(0)", 1),
		],
		5600,
	],
	grip: [
		[
			T("translateY(0)", 0),
			T("translateY(0)", 0.645, INOUT),
			T("translateY(-16px)", 0.7),
			T("translateY(-16px)", 0.8, OUT),
			T("translateY(0)", 0.84),
			T("translateY(0)", 1),
		],
		5600,
	],
	blink: [
		[
			T("scaleY(1)", 0),
			T("scaleY(1)", 0.3),
			T("scaleY(0.1)", 0.315),
			T("scaleY(1)", 0.33),
			T("scaleY(1)", 0.36),
			T("scaleY(0.1)", 0.375),
			T("scaleY(1)", 0.39),
			T("scaleY(1)", 1),
		],
		5600,
	],
	coin: [
		[
			T("translateY(0)", 0, OUT),
			T("translateY(-16px)", 0.05, "cubic-bezier(0.5, 0, 0.75, 0)"),
			T("translateY(0)", 0.1),
			T("translateY(0)", 1),
		],
		5600,
		3750,
	],
	glow: [[O(0.45, 0, "ease-in-out"), O(1, 0.5, "ease-in-out"), O(0.45, 1)], 2400],
	chips: [
		[
			T("translateY(-9px)", 0, "cubic-bezier(0.5, 0, 0.75, 0)"),
			T("translateY(3px)", 0.05, OUT),
			T("translateY(0)", 0.09),
			T("translateY(0)", 0.94, INOUT),
			T("translateY(-9px)", 1),
		],
		4800,
	],
	crow: [
		[
			T("rotate(0)", 0),
			T("rotate(0)", 0.3, OUT),
			T("rotate(13deg)", 0.37),
			T("rotate(9deg)", 0.42),
			T("rotate(13deg)", 0.47),
			T("rotate(12deg)", 0.54, INOUT),
			T("rotate(0)", 0.62),
			T("rotate(0)", 1),
		],
		4800,
	],
	slash: [[D(22, 0, OUT), D(-104, 0.2), D(-104, 1)], 4200],
	banner: [
		[
			T("skewY(0) scaleX(1)", 0, "ease-in-out"),
			T("skewY(5deg) scaleX(0.94)", 0.3, "ease-in-out"),
			T("skewY(-4deg) scaleX(1.03)", 0.68, "ease-in-out"),
			T("skewY(0) scaleX(1)", 1),
		],
		2600,
	],
	spinSlow: [[T("rotate(0)", 0), T("rotate(360deg)", 1)], 36_000],
	spin: [[T("rotate(0)", 0), T("rotate(360deg)", 1)], 14_000],
	orbit: [[D(100, 0), D(0, 1)], 3600],
	star1: [twinkle, 1900],
	star2: [twinkle, 2500, 400],
	star3: [twinkle, 1600, 700],
	shackle: [
		[
			T("translateY(0)", 0),
			T("translateY(0)", 0.5, OUT),
			T("translateY(-13px)", 0.56),
			T("translateY(-13px)", 0.72, "cubic-bezier(0.5, 0, 0.75, 0)"),
			T("translateY(0)", 0.745),
			T("translateY(-2px)", 0.76),
			T("translateY(0)", 0.775),
			T("translateY(0)", 1),
		],
		4600,
	],
	j1: [draw(0.74, 0.86), 4600],
	j2: [draw(0.79, 0.91), 4600],
	j3: [draw(0.84, 0.96), 4600],
	ring: [
		[
			{ transform: "scale(1)", opacity: 0.9, offset: 0, easing: OUT },
			{ transform: "scale(1.55)", opacity: 0, offset: 0.45 },
			{ transform: "scale(1.55)", opacity: 0, offset: 1 },
		],
		2600,
	],
} satisfies Readonly<Record<string, Move>>

const isMove = (name: string): name is keyof typeof MOVES => name in MOVES

/** Plays every `data-m` move under `root`, paused while `root` is off screen. Returns the cleanup. */
export const startMotion = (root: Element, once: boolean) => {
	const animations = [...root.querySelectorAll("[data-m]")].flatMap((element) => {
		const name = element.getAttribute("data-m") ?? ""
		if (!isMove(name)) {
			return []
		}
		const [frames, duration, delay = 0]: Move = MOVES[name]
		return [element.animate(frames, { duration, delay, iterations: once ? 1 : Infinity })]
	})
	const observer = new IntersectionObserver((entries) => {
		const visible = entries.at(-1)?.isIntersecting === true
		for (const animation of animations) {
			// `play` on a finished animation would start it again.
			if (visible && animation.playState === "paused") {
				animation.play()
			} else if (!visible && animation.playState === "running") {
				animation.pause()
			}
		}
	})
	observer.observe(root)
	return () => {
		observer.disconnect()
		for (const animation of animations) {
			animation.cancel()
		}
	}
}
