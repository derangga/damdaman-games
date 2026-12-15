import { Api } from "@damdaman/protocol"
import { createEffect, For, onSettled, Show } from "solid-js"
import { SunButton } from "../app/SunButton"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { createRatingForm } from "./form"
import "./rating.css"

const LEVELS: ReadonlyArray<Api.Stars> = [1, 2, 3, 4, 5]

const WORDS: Record<Api.Stars, () => string> = {
	1: m.rating_word_1,
	2: m.rating_word_2,
	3: m.rating_word_3,
	4: m.rating_word_4,
	5: m.rating_word_5,
}

const STAR_PATH =
	"M12 4.5L14.65 9.26L19.99 10.3L16.28 14.29L16.94 19.7L12 17.4L7.06 19.7L7.72 14.29L4.01 10.3L9.35 9.26Z"

const Layer = (props: { tone: "on" | "off" }) => (
	<g class={`rating-layer rating-layer-${props.tone}`}>
		<use
			href="#rating-shape"
			fill={`url(#rating-fill-${props.tone})`}
			stroke={`url(#rating-fill-${props.tone})`}
			stroke-width="3"
			stroke-linejoin="round"
		/>
		<rect
			x="0"
			y="0"
			width="24"
			height="24"
			fill={props.tone === "on" ? "#AA5A00" : "#4A5F86"}
			mask="url(#rating-shade)"
		/>
		<ellipse
			cx="9.4"
			cy="9.6"
			rx="2.7"
			ry="1.3"
			transform="rotate(-30 9.4 9.6)"
			fill="#fff"
			opacity="0.75"
			filter="url(#rating-soft)"
			clip-path="url(#rating-clip)"
		/>
	</g>
)

const StarIcon = (props: { class?: string; "data-pop"?: string }) => (
	<svg class={props.class} data-pop={props["data-pop"]} viewBox="2 2 20 21" aria-hidden="true">
		<ellipse
			cx="12"
			cy="21.4"
			rx="6"
			ry="1.4"
			fill="rgb(11 46 102 / 0.4)"
			filter="url(#rating-blur)"
		/>
		<Layer tone="off" />
		<Layer tone="on" />
	</svg>
)

const StarDefs = () => (
	<svg class="rating-defs" width="0" height="0" aria-hidden="true">
		<defs>
			<path id="rating-shape" d={STAR_PATH} />
			<clipPath id="rating-clip">
				<path d={STAR_PATH} />
			</clipPath>
			<radialGradient id="rating-fill-on" gradientUnits="userSpaceOnUse" cx="9.7" cy="8.5" r="16">
				<stop offset="0" stop-color="#FFF4A3" />
				<stop offset="0.45" stop-color="#FFD60A" />
				<stop offset="0.85" stop-color="#F5A300" />
				<stop offset="1" stop-color="#D98200" />
			</radialGradient>
			<radialGradient id="rating-fill-off" gradientUnits="userSpaceOnUse" cx="9.7" cy="8.5" r="16">
				<stop offset="0" stop-color="#F2F5FA" />
				<stop offset="0.5" stop-color="#C9D3E3" />
				<stop offset="1" stop-color="#9EAECA" />
			</radialGradient>
			<linearGradient
				id="rating-shade-light"
				gradientUnits="userSpaceOnUse"
				x1="2.5"
				y1="3"
				x2="21.5"
				y2="21.2"
			>
				<stop offset="0.35" stop-color="#000" />
				<stop offset="1" stop-color="#595959" />
			</linearGradient>
			<mask id="rating-shade" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
				<use
					href="#rating-shape"
					fill="url(#rating-shade-light)"
					stroke="url(#rating-shade-light)"
					stroke-width="3"
					stroke-linejoin="round"
				/>
			</mask>
			<filter id="rating-soft" x="-50%" y="-50%" width="200%" height="200%">
				<feGaussianBlur stdDeviation="0.7" />
			</filter>
			<filter id="rating-blur" x="-50%" y="-100%" width="200%" height="300%">
				<feGaussianBlur stdDeviation="0.9" />
			</filter>
		</defs>
	</svg>
)

const SPARKS = [0, 1, 2, 3, 4, 5]

export const RatingDialog = (props: {
	open: boolean
	onDismiss: () => void
	onSent: () => void
	onDone: () => void
}) => {
	const form = createRatingForm({
		onDismiss: () => props.onDismiss(),
		onSent: () => props.onSent(),
		onDone: () => props.onDone(),
	})
	let dialog: HTMLDialogElement | undefined
	let fieldset: HTMLFieldSetElement | undefined
	let byPointer = false
	let pressedBackdrop = false

	createEffect(
		() => props.open,
		(open) => {
			const el = dialog
			if (!el) {
				return
			}
			if (open && !el.open) {
				form.reset()
				el.showModal()
			} else if (!open && el.open) {
				el.close()
			}
		},
	)
	createEffect(form.phase, (phase) => {
		if (phase === "sent") {
			dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus()
		}
	})

	onSettled(() => {
		const onPress = (event: Event) => {
			byPointer =
				event.type === "pointerdown" &&
				fieldset !== undefined &&
				event.composedPath().includes(fieldset)
			pressedBackdrop = event.type === "pointerdown" && event.target === dialog
		}
		const onClick = (event: MouseEvent) => {
			if (pressedBackdrop && event.target === dialog) {
				form.leave()
			}
		}
		dialog?.addEventListener("pointerdown", onPress)
		dialog?.addEventListener("click", onClick)
		dialog?.addEventListener("keydown", onPress)
		return () => {
			dialog?.removeEventListener("pointerdown", onPress)
			dialog?.removeEventListener("click", onClick)
			dialog?.removeEventListener("keydown", onPress)
		}
	})

	return (
		<dialog
			ref={(node) => (dialog = node)}
			class="rating-dialog"
			aria-labelledby="rating-title"
			onCancel={(event) => {
				event.preventDefault()
				form.leave()
			}}
			onClose={() => {
				if (props.open && dialog?.isConnected && !dialog.open) {
					dialog.showModal()
				}
			}}
		>
			<StarDefs />
			<Show
				when={form.phase() !== "sent"}
				fallback={
					<div class="rating-inner rating-thanks">
						<div class="rating-thanks-mark" aria-hidden="true">
							<For each={SPARKS}>
								{(spark) => <span class={`rating-spark rating-spark-${spark}`} />}
							</For>
							<StarIcon class="rating-thanks-star" />
						</div>
						<h2 id="rating-title" class="rating-title">
							{m.rating_thanks_title()}
						</h2>
						<p class="rating-thanks-body">{m.rating_thanks_body()}</p>
						<SunButton data-autofocus onClick={() => form.leave()}>
							{m.rating_close()}
						</SunButton>
					</div>
				}
			>
				<div class="rating-inner">
					<h2 id="rating-title" class="rating-title">
						{m.rating_title()}
					</h2>
					<fieldset ref={(node) => (fieldset = node)} class="rating-stars">
						<legend class="rating-sr">{m.rating_stars_legend()}</legend>
						<For each={LEVELS}>
							{(level) => (
								<label class="rating-star" data-on={(form.stars() ?? 0) >= level ? "" : undefined}>
									<input
										type="radio"
										name="rating-stars"
										class="rating-radio"
										value={level}
										required
										checked={form.stars() === level}
										onChange={() => {
											form.pick(level, byPointer)
											byPointer = false
										}}
									/>
									<span class="rating-sr">{m.rating_stars_count({ count: level })}</span>
									<span class="rating-star-arrive">
										<StarIcon
											class="rating-star-icon"
											data-pop={
												(form.stars() ?? 0) >= level ? (form.pop() ?? undefined) : undefined
											}
										/>
									</span>
								</label>
							)}
						</For>
					</fieldset>
					<p class="rating-word" aria-live="polite">
						<Show when={form.leaving()} keyed>
							{(word) => (
								<span
									class="rating-word-out"
									aria-hidden="true"
									onAnimationEnd={() => form.clearLeaving()}
								>
									{WORDS[word]()}
								</span>
							)}
						</Show>
						<Show when={form.stars()} keyed>
							{(word) => <span class="rating-word-in">{WORDS[word]()}</span>}
						</Show>
					</p>
					<div class="rating-feedback">
						<label for="rating-feedback" class="rating-feedback-label">
							{m.rating_feedback_label()}
						</label>
						<textarea
							id="rating-feedback"
							class="rating-textarea"
							maxlength={Api.FEEDBACK_MAX}
							rows={3}
							value={form.feedback()}
							onInput={(event) => form.setFeedback(event.currentTarget.value)}
							aria-describedby="rating-count"
						/>
						<span id="rating-count" class="rating-count">
							{m.rating_feedback_count({ count: form.feedback().length })}
						</span>
					</div>
					<Show when={form.failed()}>
						<p class="rating-error" role="alert">
							{m.rating_error()}
						</p>
					</Show>
					<div class="rating-actions" data-shake={form.shake() ?? undefined}>
						<Button.Slate disabled={form.phase() === "sending"} onClick={() => form.leave()}>
							{m.rating_not_now()}
						</Button.Slate>
						<SunButton
							disabled={form.stars() === null || form.phase() === "sending"}
							onClick={() => void form.submit()}
						>
							{form.phase() === "sending" ? m.rating_sending() : m.rating_submit()}
						</SunButton>
					</div>
				</div>
			</Show>
		</dialog>
	)
}
