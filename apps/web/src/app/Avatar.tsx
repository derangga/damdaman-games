import { initials } from "./lobby-messages"
import "../ui/card.css"

/** The player's initials in the match's seat style: A is white, B is red. The name is read elsewhere. */
export const Avatar = ({ name, seat = "A" }: { name: string; seat?: "A" | "B" }) => (
	<div className="avatar lobby-avatar" data-seat={seat} aria-hidden="true">
		{initials(name)}
	</div>
)
