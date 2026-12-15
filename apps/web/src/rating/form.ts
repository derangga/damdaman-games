import type { Api } from "@damdaman/protocol"
import { createSignal } from "solid-js"
import { playSound } from "../audio/engine"
import { sendRating } from "./api"

export type Phase = "form" | "sending" | "sent"
export const createRatingForm = (
	props: { onDismiss: () => void; onSent: () => void; onDone: () => void },
	send: (payload: Api.RatingPayload) => Promise<"sent" | "failed"> = sendRating,
) => {
	const [stars, setStars] = createSignal<Api.Stars | null>(null)
	const [leaving, setLeaving] = createSignal<Api.Stars | null>(null)
	const [feedback, setFeedback] = createSignal("")
	const [phase, setPhase] = createSignal<Phase>("form")
	const [pop, setPop] = createSignal<"a" | "b" | null>(null)
	const [failures, setFailures] = createSignal(0)
	const [failed, setFailed] = createSignal(false)

	return {
		stars,
		leaving,
		feedback,
		setFeedback,
		phase,
		pop,
		failed,
		shake: () => {
			if (!failed()) {
				return null
			}
			return failures() % 2 === 0 ? "a" : "b"
		},
		clearLeaving: () => setLeaving(null),
		pick: (next: Api.Stars, byPointer: boolean) => {
			const before = stars()
			if (before !== null && before !== next) {
				setLeaving(before)
			}
			setStars(next)
			if (!byPointer) {
				setPop(null)
			} else {
				setPop(pop() === "a" ? "b" : "a")
			}
			playSound("tap", { rate: 0.9 + next * 0.08 })
		},
		submit: async () => {
			const picked = stars()
			if (picked === null || phase() !== "form") {
				return
			}
			setPhase("sending")
			setFailed(false)
			const result = await send({ stars: picked, feedback: feedback() })
			if (result === "sent") {
				setPhase("sent")
				props.onSent()
			} else {
				setPhase("form")
				setFailures(failures() + 1)
				setFailed(true)
			}
		},
		leave: () => {
			const now = phase()
			if (now === "form") {
				props.onDismiss()
			} else if (now === "sent") {
				props.onDone()
			}
		},
		reset: () => {
			setStars(null)
			setLeaving(null)
			setFeedback("")
			setPhase("form")
			setPop(null)
			setFailed(false)
		},
	}
}
