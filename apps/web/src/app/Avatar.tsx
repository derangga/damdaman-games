import { initials } from "./lobby-messages"
import "../ui/card.css"

export const Avatar = (props: { name: string; seat?: "A" | "B" }) => (
	<div class="avatar lobby-avatar" data-seat={props.seat ?? "A"} aria-hidden="true">
		{initials(props.name)}
	</div>
)
