import { board } from "@damdaman/engine"
import type { PointId, Seat } from "@damdaman/engine"
import { createRenderer } from "@damdaman/renderer"
import type { AnimStep as RenderStep, Renderer, StoneInstance } from "@damdaman/renderer"
import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { useContext, useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"
import { m } from "../paraglide/messages.js"
import { pickTheme, settingsAtom } from "../settings/settings"
import { useReducedMotion } from "../ui/useReducedMotion"
import { hintsAtom, localAtom } from "./store"
import type { MatchActions } from "./store"
import type { AnimStep, MatchView } from "./types"

/** The renderer's step: a DAM claim has no path and only removes stones. */
const renderStep = (step: AnimStep): RenderStep =>
	step.kind === "turn"
		? { path: step.path, captured: step.captured }
		: { path: [], captured: step.points }

const stonesOf = (view: MatchView): Array<StoneInstance> =>
	[...view.game.board].map(([point, { seat, king }]) => ({ point, seat, king }))

/**
 * The canvas. It shows the game's stones except while the queue animates: the animation ends on the new position.
 * `orientation` is the seat at the bottom: A for the whole local match (`view.you` follows the player to move there),
 * the player's own seat online.
 */
export const BoardView = ({
	view,
	orientation,
	actions,
	picks,
	onTap,
	overlay,
}: {
	view: MatchView
	orientation: Seat
	actions: MatchActions
	/** Stones marked while calling DAM. Null when not calling. */
	picks: ReadonlyArray<PointId> | null
	onTap: (point: PointId) => void
	/** Drawn over the canvas, inside the board's box. It must not take taps. */
	overlay?: ReactNode
}) => {
	const canvas = useRef<HTMLCanvasElement>(null)
	const [renderer, setRenderer] = useState<Renderer | null>(null)
	const [failed, setFailed] = useState(false)
	// The renderer that is live now. A pick that resolves after it changed is dropped.
	const current = useRef<Renderer | null>(null)
	const registry = useContext(RegistryContext)
	const reduced = useReducedMotion()
	const { path, queue, pending } = useAtomValue(localAtom)
	const hints = useAtomValue(hintsAtom)
	const mode = view.setup.rules.mode
	const animating = queue.length > 0
	const head = queue[0]

	useEffect(() => {
		const target = canvas.current
		if (!target) {
			return
		}
		const created = createRenderer()
		// The player's own look, read once for this match: Random picks its theme here, so a re-render never rerolls it.
		// Both calls come before `init`, so the first picture is not a fade.
		const settings = registry.get(settingsAtom)
		created.setBoardTheme(pickTheme(settings))
		created.setStoneStyle(settings.stoneStyle)
		let live = true
		const start = async () => {
			try {
				await created.init(target)
			} catch (error) {
				// The renderer's own message is English diagnostics: the player gets one translated line, a developer the error.
				// `reportError` reaches the browser console and any error handler, and needs no lint exemption like `console`.
				reportError(error)
				if (live) {
					setFailed(true)
				}
				return
			}
			if (live) {
				created.setBoard(board(mode))
				current.current = created
				setRenderer(created)
			}
		}
		void start()
		return () => {
			live = false
			created.dispose()
			current.current = null
			setRenderer(null)
		}
	}, [mode, registry])

	useEffect(() => renderer?.setReducedMotion(reduced), [renderer, reduced])
	useEffect(() => renderer?.setOrientation(orientation), [renderer, orientation])

	const picking = picks !== null
	// Picks pop with the DAM step, so the stones are put back only when picking ends.
	useEffect(() => {
		if (renderer && !animating) {
			renderer.updateStones(stonesOf(view))
		}
	}, [renderer, view, animating, picking])

	useEffect(() => {
		renderer?.showPath(picks ? [] : path, picks ?? hints)
	}, [renderer, path, hints, picks])

	useEffect(() => {
		if (!renderer || !head) {
			return
		}
		let live = true
		void renderer.animate([renderStep(head)]).then(() => live && actions.stepDone())
		return () => {
			live = false
		}
	}, [renderer, head, actions])

	const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
		if (!renderer) {
			return
		}
		const rect = event.currentTarget.getBoundingClientRect()
		// The pick runs in the render worker, so it resolves later.
		void renderer.pick(event.clientX - rect.left, event.clientY - rect.top).then((point) => {
			if (current.current !== renderer) {
				return
			}
			// The renderer picks from the board's points, so this finds the engine's id for it.
			const id = board(mode).points.find((p) => p === point)
			if (id) {
				onTap(id)
			}
		})
	}

	return (
		<div className="board" data-picking={picking}>
			{/* A canvas transfers to the render worker once, so each mode gets a fresh element. */}
			<canvas
				key={mode}
				ref={canvas}
				role="img"
				aria-label={m.board_label()}
				aria-busy={animating || pending}
				onPointerDown={onPointerDown}
			/>
			{overlay}
			<BoardNote failed={failed} ready={renderer !== null} />
		</div>
	)
}

/** That the board failed to start, or a skeleton until it is ready, or nothing. */
const BoardNote = ({ failed, ready }: { failed: boolean; ready: boolean }) => {
	if (failed) {
		return (
			<p className="board-note" role="alert">
				{m.board_failed()}
			</p>
		)
	}
	if (ready) {
		return null
	}
	return <div className="board-skeleton" aria-hidden="true" />
}
