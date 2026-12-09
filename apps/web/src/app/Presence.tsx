import type { Api } from "@damdaman/protocol"
import { m } from "../paraglide/messages.js"
import "./presence.css"

const LABELS: Record<Api.Presence, () => string> = {
	online: m.friends_presence_online,
	in_match: m.friends_presence_in_match,
	offline: m.friends_presence_offline,
}

/** The dot and the words of a friend's presence. The dot is a second cue: the label always says it. */
export const PresenceLabel = ({ presence, id }: { presence: Api.Presence; id?: string }) => (
	<span id={id} className="presence">
		<span className={`presence-dot presence-${presence}`} aria-hidden="true" />
		{LABELS[presence]()}
	</span>
)
