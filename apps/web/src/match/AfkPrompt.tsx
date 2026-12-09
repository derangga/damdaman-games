import { Show, onSettled } from "solid-js"
import { playSound } from "../audio/engine"
import { m } from "../paraglide/messages.js"

const secondsTo = (deadline: number, now: number) => Math.max(0, Math.ceil((deadline - now) / 1000))

/**
 * The Room asks the player to move whether they are still there ("Still-there check" in the system design). A modal
 * dialog with one button: Escape does not close it, because only the button answers. It plays the turn sound and
 * puts the question in the tab title, so a player in another tab hears and sees it. `now` is the Room's time.
 */
const AfkPrompt = (props: { deadline: number; now: number; onPresent: () => void }) => {
	let dialog: HTMLDialogElement | undefined

	onSettled(() => {
		const el = dialog
		const title = document.title
		document.title = m.afk_tab_title()
		el?.showModal()
		el?.querySelector<HTMLElement>("button")?.focus()
		playSound("turn")
		return () => {
			document.title = title
			el?.close()
		}
	})
	return (
		<dialog
			ref={(node) => (dialog = node)}
			class="match-sheet"
			role="alertdialog"
			aria-labelledby="afk-title"
			aria-describedby="afk-body"
			onCancel={(event) => event.preventDefault()}
		>
			<h2 id="afk-title">{m.afk_title()}</h2>
			<p id="afk-body">{m.afk_body({ seconds: secondsTo(props.deadline, props.now) })}</p>
			<button
				type="button"
				class="ghost-btn"
				// Never disabled: a tap lost to a dropped socket can be sent again, and a repeat changes nothing.
				onClick={() => props.onPresent()}
			>
				{m.afk_button()}
			</button>
		</dialog>
	)
}

/** What the other player sees while the Room waits for an answer. */
const AfkNote = (props: { name: string; deadline: number; now: number }) => (
	<p class="draw-note" role="status">
		{m.afk_waiting({ name: props.name, seconds: secondsTo(props.deadline, props.now) })}
	</p>
)

/** A still-there check that waits for an answer: the prompt for the player to move, the note for the other. */
export const AfkCheck = (props: {
	mine: boolean
	name: string
	deadline: number
	now: number
	onPresent: () => void
}) => (
	<Show
		when={props.mine}
		fallback={<AfkNote name={props.name} deadline={props.deadline} now={props.now} />}
	>
		<AfkPrompt deadline={props.deadline} now={props.now} onPresent={() => props.onPresent()} />
	</Show>
)
