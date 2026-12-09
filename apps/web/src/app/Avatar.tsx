import { initials } from "./lobby-messages"
import "../ui/card.css"

/** The player's initials in the match's seat style: A is white, B is red. The name is read elsewhere. */
export const Avatar = (props: { name: string; seat?: "A" | "B" }) => (
	<div class="avatar lobby-avatar" data-seat={props.seat ?? "A"} aria-hidden="true">
		{initials(props.name)}
	</div>
)
