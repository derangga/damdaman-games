import type { Api, UserId } from "@damdaman/protocol"
import { createSignal } from "solid-js"
import { promptDue, readPrompt } from "./prompt"
import type { PromptState } from "./prompt"
export const createPromptGate = (deps: {
	me: () => Api.Me | null
	invitesIn: () => number
	read?: (userId: UserId) => PromptState
}) => {
	const read = deps.read ?? readPrompt
	const [handled, setHandled] = createSignal(false)
	const [sent, setSent] = createSignal(false)
	const [shown, setShown] = createSignal(false)
	const due = () => {
		const user = deps.me()
		return user !== null && !user.rated && promptDue(read(user.userId))
	}
	return {
		open: () => !handled() && (sent() || (due() && (shown() || deps.invitesIn() === 0))),
		shown: () => setShown(true),
		sent: () => setSent(true),
		handle: () => setHandled(true),
	}
}
