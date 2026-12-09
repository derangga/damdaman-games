import { board, pointId } from "@damdaman/engine"
import { createRenderer } from "@damdaman/renderer"
import type { Renderer, StoneInstance } from "@damdaman/renderer"
import { createEffect, createSignal, onSettled, Show } from "solid-js"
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
export const BoardPreview = (props: Pick<Settings, "theme" | "stoneStyle">) => {
	let canvas: HTMLCanvasElement | undefined
	const [renderer, setRenderer] = createSignal<Renderer | null>(null)
	const [failed, setFailed] = createSignal(false)
	const reduced = useReducedMotion()

	onSettled(() => {
		if (!canvas) {
			return
		}
		const target = canvas
		const created = createRenderer()
		// The first look is set before `init`, so the preview opens without a fade. The effects below keep it current.
		created.setBoardTheme(props.theme)
		created.setStoneStyle(props.stoneStyle)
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
		}
	})

	createEffect(
		() => [renderer(), reduced()] as const,
		([created, value]) => {
			created?.setReducedMotion(value)
		},
	)
	createEffect(
		() => [renderer(), props.theme] as const,
		([created, theme]) => {
			created?.setBoardTheme(theme)
		},
	)
	createEffect(
		() => [renderer(), props.stoneStyle] as const,
		([created, style]) => {
			created?.setStoneStyle(style)
		},
	)

	return (
		<div class="settings-preview">
			<canvas ref={(node) => (canvas = node)} role="img" aria-label={m.settings_preview_label()} />
			<Show when={failed()}>
				<p class="settings-preview-note">{m.settings_preview_failed()}</p>
			</Show>
		</div>
	)
}
