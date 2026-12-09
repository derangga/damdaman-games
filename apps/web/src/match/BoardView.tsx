import { board } from "@damdaman/engine"
import type { Mode, PointId, Seat } from "@damdaman/engine"
import { createRenderer } from "@damdaman/renderer"
import type { AnimStep as RenderStep, Renderer, StoneInstance } from "@damdaman/renderer"
import { RegistryContext, useAtomValue } from "@effect/atom-solid"
import {
	createEffect,
	createMemo,
	createSignal,
	Match,
	onSettled,
	Show,
	Switch,
	useContext,
} from "solid-js"
import type { Element } from "solid-js"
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

type Props = {
	view: MatchView
	orientation: Seat
	actions: MatchActions
	/** Stones marked while calling DAM. Null when not calling. */
	picks: ReadonlyArray<PointId> | null
	onTap: (point: PointId) => void
	/** Drawn over the canvas, inside the board's box. It must not take taps. */
	overlay?: Element
}

/**
 * The canvas. It shows the game's stones except while the queue animates: the animation ends on the new position.
 * `orientation` is the seat at the bottom: A for the whole local match (`view.you` follows the player to move there),
 * the player's own seat online.
 */
export const BoardView = (props: Props) => (
	// A canvas transfers to the render worker once, so each mode gets a fresh element.
	<Show when={props.view.setup.rules.mode} keyed>
		{(mode) => <Board {...props} mode={mode} />}
	</Show>
)

const Board = (props: Props & { mode: Mode }) => {
	let canvas: HTMLCanvasElement | undefined
	const [renderer, setRenderer] = createSignal<Renderer | null>(null)
	const [failed, setFailed] = createSignal(false)
	// The renderer that is live now. A pick that resolves after it was disposed is dropped.
	let current: Renderer | null = null
	const registry = useContext(RegistryContext)
	const reduced = useReducedMotion()
	const local = useAtomValue(() => localAtom)
	const hints = useAtomValue(() => hintsAtom)
	const path = createMemo(() => local().path)
	const animating = createMemo(() => local().queue.length > 0)
	const head = createMemo(() => local().queue[0])
	// Memos, so a view that lands mid-hop does not re-run the effects below: the animation would restart.
	const actions = createMemo(() => props.actions)
	const orientation = createMemo(() => props.orientation)
	const picking = () => props.picks !== null

	// After the canvas is in the DOM: a canvas transfers to the render worker once.
	onSettled(() => {
		const target = canvas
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
				created.setBoard(board(props.mode))
				current = created
				setRenderer(created)
			}
		}
		void start()
		return () => {
			live = false
			created.dispose()
			current = null
		}
	})

	createEffect(
		() => [renderer(), reduced()] as const,
		([r, on]) => {
			r?.setReducedMotion(on)
		},
	)
	createEffect(
		() => [renderer(), orientation()] as const,
		([r, seat]) => {
			r?.setOrientation(seat)
		},
	)

	// Picks pop with the DAM step, so the stones are put back only when picking ends.
	createEffect(
		() => ({ r: renderer(), view: props.view, animating: animating(), picking: picking() }),
		({ r, view, animating: busy }) => {
			if (r && !busy) {
				r.updateStones(stonesOf(view))
			}
		},
	)

	createEffect(
		() => ({ r: renderer(), path: path(), hints: hints(), picks: props.picks }),
		({ r, path: steps, hints: marks, picks }) => {
			r?.showPath(picks ? [] : steps, picks ?? marks)
		},
	)

	createEffect(
		() => [renderer(), head(), actions()] as const,
		([r, step, actions]) => {
			if (!r || !step) {
				return
			}
			let live = true
			void r.animate([renderStep(step)]).then(() => live && actions.stepDone())
			return () => {
				live = false
			}
		},
	)

	const onPointerDown = (event: PointerEvent & { currentTarget: HTMLCanvasElement }) => {
		const r = renderer()
		if (!r) {
			return
		}
		const rect = event.currentTarget.getBoundingClientRect()
		// The pick runs in the render worker, so it resolves later.
		void r.pick(event.clientX - rect.left, event.clientY - rect.top).then((point) => {
			if (current !== r) {
				return
			}
			// The renderer picks from the board's points, so this finds the engine's id for it.
			const id = board(props.mode).points.find((p) => p === point)
			if (id) {
				props.onTap(id)
			}
		})
	}

	return (
		<div class="board" data-picking={picking() ? "true" : "false"}>
			<canvas
				ref={(node) => (canvas = node)}
				role="img"
				aria-label={m.board_label()}
				aria-busy={animating() || local().pending ? "true" : "false"}
				onPointerDown={onPointerDown}
			/>
			{props.overlay}
			<BoardNote failed={failed()} ready={renderer() !== null} />
		</div>
	)
}

/** That the board failed to start, or a skeleton until it is ready, or nothing. */
const BoardNote = (props: { failed: boolean; ready: boolean }) => (
	<Switch>
		<Match when={props.failed}>
			<p class="board-note" role="alert">
				{m.board_failed()}
			</p>
		</Match>
		<Match when={!props.ready}>
			<div class="board-skeleton" aria-hidden="true" />
		</Match>
	</Switch>
)
