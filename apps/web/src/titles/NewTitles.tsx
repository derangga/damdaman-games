import type { Title } from "@damdaman/protocol"
import { createSignal, For, onSettled, Show } from "solid-js"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { useReducedMotion } from "../ui/useReducedMotion"
import { wearTitle } from "./api"
import { TITLE_NAMES } from "./names"
import { TitlePlate } from "./TitlePlate"
import "./titles.css"

export const TITLE_HOWS: Readonly<Record<Title, () => string>> = {
	tuyul: m.titles_how_tuyul,
	buto: m.titles_how_buto,
	rahwana: m.titles_how_rahwana,
	jago: m.titles_how_jago,
	pendekar: m.titles_how_pendekar,
	senopati: m.titles_how_senopati,
	mahapatih: m.titles_how_mahapatih,
	cakrawarti: m.titles_how_cakrawarti,
	"juru-kunci": m.titles_how_juru_kunci,
	"tiga-jurus": m.titles_how_tiga_jurus,
	kebal: m.titles_how_kebal,
}

const LEAVE: KeyframeAnimationOptions = {
	duration: 180,
	easing: "cubic-bezier(0.23, 1, 0.32, 1)",
	fill: "forwards",
}

export const NewTitleCard = (props: {
	title: Title
	saving: boolean
	failed: boolean
	onWear: () => void
}) => (
	<section class="title-card">
		<div class="title-card-news" role="status">
			<h2>{m.titles_new()}</h2>
			<div class="title-card-plate">
				<TitlePlate title={props.title} scale={0.8} />
			</div>
			<p>{TITLE_HOWS[props.title]()}</p>
		</div>
		<Show when={props.failed}>
			<p class="titles-problem" role="alert">
				{m.titles_wear_failed()}
			</p>
		</Show>
		<Button.Slate disabled={props.saving} onClick={() => props.onWear()}>
			{m.titles_wear_it()}
		</Button.Slate>
	</section>
)

/** Takes the focus from the button that left with the cards, so a screen reader says what happened. */
const WornNote = (props: { title: Title }) => {
	let note: HTMLParagraphElement | undefined
	onSettled(() => {
		note?.focus({ preventScroll: true })
	})
	return (
		<p ref={(node) => (note = node)} class="sr-only" tabindex="-1">
			{m.titles_now_wearing({ title: TITLE_NAMES[props.title] })}
		</p>
	)
}

/** A player wears one title, so wearing any of them closes all the cards. */
export const NewTitles = (props: { titles: ReadonlyArray<Title> }) => {
	const [worn, setWorn] = createSignal<Title | null>(null)
	const [saving, setSaving] = createSignal(false)
	const [failed, setFailed] = createSignal<Title | null>(null)
	const reduced = useReducedMotion()
	let cards: HTMLDivElement | undefined

	const wear = async (title: Title) => {
		const pressed = cards?.querySelector<HTMLElement>(":focus")
		setSaving(true)
		setFailed(null)
		if ((await wearTitle(title)) === "worn") {
			const down = reduced() ? "none" : "translateY(8px)"
			await cards?.animate([{}, { opacity: 0, transform: down }], LEAVE).finished
			setWorn(title)
		} else {
			setFailed(title)
			// Saving disabled the button, which drops its focus. It is enabled again by the next frame.
			requestAnimationFrame(() => pressed?.focus({ preventScroll: true }))
		}
		setSaving(false)
	}
	return (
		<Show
			when={worn()}
			fallback={
				<div ref={(node) => (cards = node)} class="new-titles">
					<For each={props.titles}>
						{(title) => (
							<NewTitleCard
								title={title}
								saving={saving()}
								failed={failed() === title}
								onWear={() => void wear(title)}
							/>
						)}
					</For>
				</div>
			}
		>
			{(title) => <WornNote title={title()} />}
		</Show>
	)
}
