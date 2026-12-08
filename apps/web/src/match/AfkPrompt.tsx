import { useEffect, useRef } from "react"
import { playSound } from "../audio/engine"
import { m } from "../paraglide/messages.js"

const secondsTo = (deadline: number, now: number) => Math.max(0, Math.ceil((deadline - now) / 1000))

/**
 * The Room asks the player to move whether they are still there ("Still-there check" in the system design). A modal
 * dialog with one button: Escape does not close it, because only the button answers. It plays the turn sound and
 * puts the question in the tab title, so a player in another tab hears and sees it. `now` is the Room's time.
 */
const AfkPrompt = ({
	deadline,
	now,
	onPresent,
}: {
	deadline: number
	now: number
	onPresent: () => void
}) => {
	const dialog = useRef<HTMLDialogElement>(null)

	useEffect(() => {
		const el = dialog.current
		const title = document.title
		document.title = m.afk_tab_title()
		el?.showModal()
		el?.querySelector<HTMLElement>("button")?.focus()
		playSound("turn")
		return () => {
			document.title = title
			el?.close()
		}
	}, [])
	return (
		<dialog
			ref={dialog}
			className="match-sheet"
			role="alertdialog"
			aria-labelledby="afk-title"
			aria-describedby="afk-body"
			onCancel={(event) => event.preventDefault()}
		>
			<h2 id="afk-title">{m.afk_title()}</h2>
			<p id="afk-body">{m.afk_body({ seconds: secondsTo(deadline, now) })}</p>
			<button
				type="button"
				className="ghost-btn"
				// Never disabled: a tap lost to a dropped socket can be sent again, and a repeat changes nothing.
				onClick={onPresent}
			>
				{m.afk_button()}
			</button>
		</dialog>
	)
}

/** What the other player sees while the Room waits for an answer. */
const AfkNote = ({ name, deadline, now }: { name: string; deadline: number; now: number }) => (
	<p className="draw-note" role="status">
		{m.afk_waiting({ name, seconds: secondsTo(deadline, now) })}
	</p>
)

/** A still-there check that waits for an answer: the prompt for the player to move, the note for the other. */
export const AfkCheck = ({
	mine,
	name,
	deadline,
	now,
	onPresent,
}: {
	mine: boolean
	name: string
	deadline: number
	now: number
	onPresent: () => void
}) =>
	mine ? (
		<AfkPrompt deadline={deadline} now={now} onPresent={onPresent} />
	) : (
		<AfkNote name={name} deadline={deadline} now={now} />
	)
