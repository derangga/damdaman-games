import { board, pointId } from "@damdaman/engine"
import { createRenderer } from "@damdaman/renderer"
import type { Renderer, StoneInstance } from "@damdaman/renderer"
import { useEffect, useRef, useState } from "react"
import { m } from "../paraglide/messages.js"
import { useReducedMotion } from "../ui/useReducedMotion"
import type { Settings } from "./settings"

/** A fixed position on the full board: a few stones for each side and one king. */
const SAMPLE: ReadonlyArray<StoneInstance> = [
	{ point: pointId(0, 6), seat: "A", king: false },
	{ point: pointId(2, 6), seat: "A", king: false },
	{ point: pointId(4, 6), seat: "A", king: false },
	{ point: pointId(1, 5), seat: "A", king: false },
	{ point: pointId(3, 4), seat: "A", king: true },
	{ point: pointId(1, 2), seat: "B", king: false },
	{ point: pointId(3, 2), seat: "B", king: false },
	{ point: pointId(2, 3), seat: "B", king: false },
	{ point: pointId(0, 3), seat: "B", king: false },
]

/** The board in the player's theme and stones, as they change. Its own renderer: nothing here reaches a match. */
export const BoardPreview = ({ theme, stoneStyle }: Pick<Settings, "theme" | "stoneStyle">) => {
	const canvas = useRef<HTMLCanvasElement>(null)
	const [renderer, setRenderer] = useState<Renderer | null>(null)
	const [failed, setFailed] = useState(false)
	const reduced = useReducedMotion()
	// The first look is set before `init`, so the preview opens without a fade. The effect below keeps it current.
	const first = useRef({ theme, stoneStyle })

	useEffect(() => {
		const target = canvas.current
		if (!target) {
			return
		}
		const created = createRenderer()
		created.setBoardTheme(first.current.theme)
		created.setStoneStyle(first.current.stoneStyle)
		let live = true
		const start = async () => {
			try {
				await created.init(target)
			} catch {
				if (live) {
					setFailed(true)
				}
				return
			}
			if (live) {
				created.setBoard(board(16))
				created.updateStones(SAMPLE)
				setRenderer(created)
			}
		}
		void start()
		return () => {
			live = false
			created.dispose()
			setRenderer(null)
		}
	}, [])

	useEffect(() => renderer?.setReducedMotion(reduced), [renderer, reduced])
	useEffect(() => renderer?.setBoardTheme(theme), [renderer, theme])
	useEffect(() => renderer?.setStoneStyle(stoneStyle), [renderer, stoneStyle])

	return (
		<div className="settings-preview">
			<canvas ref={canvas} role="img" aria-label={m.settings_preview_label()} />
			{failed && <p className="settings-preview-note">{m.settings_preview_failed()}</p>}
		</div>
	)
}
