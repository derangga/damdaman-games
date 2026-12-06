const pad = (a: string, b: string) => Number.parseFloat(a) + Number.parseFloat(b)

/** The content box in CSS pixels, the same box the ResizeObserver reports. */
export const contentSize = (el: HTMLElement): [number, number] => {
	const cs = getComputedStyle(el)
	return [
		el.clientWidth - pad(cs.paddingLeft, cs.paddingRight),
		el.clientHeight - pad(cs.paddingTop, cs.paddingBottom),
	]
}

// shortcut: reads devicePixelRatio per resize, so a zoom that keeps the CSS size stays blurry until the next resize.
/**
 * Calls `onSize` now and on every resize of the canvas's content box. Main thread only: a worker has no DOM to
 * measure, so it is told the size. Returns the function that stops watching.
 */
export const observeSize = (
	canvas: HTMLCanvasElement,
	onSize: (width: number, height: number, dpr: number) => void,
): (() => void) => {
	const observer = new ResizeObserver((entries) => {
		const rect = entries.at(-1)?.contentRect
		if (rect) {
			onSize(rect.width, rect.height, devicePixelRatio || 1)
		}
	})
	observer.observe(canvas)
	const [width, height] = contentSize(canvas)
	onSize(width, height, devicePixelRatio || 1)
	return () => observer.disconnect()
}
