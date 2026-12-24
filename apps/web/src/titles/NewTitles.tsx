import type { Title } from "@damdaman/protocol"
import { createSignal, For, Show } from "solid-js"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { wearTitle } from "./api"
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

export const NewTitleCard = (props: {
	title: Title
	worn: boolean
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
		<Button.Slate disabled={props.saving || props.worn} onClick={() => props.onWear()}>
			{props.worn ? m.titles_wearing() : m.titles_wear_it()}
		</Button.Slate>
	</section>
)

export const NewTitles = (props: { titles: ReadonlyArray<Title> }) => {
	// One for all the cards: wearing a second title takes the first one off.
	const [worn, setWorn] = createSignal<Title | null>(null)
	const [saving, setSaving] = createSignal(false)
	const [failed, setFailed] = createSignal<Title | null>(null)
	const wear = async (title: Title) => {
		setSaving(true)
		setFailed(null)
		if ((await wearTitle(title)) === "worn") {
			setWorn(title)
		} else {
			setFailed(title)
		}
		setSaving(false)
	}
	return (
		<div class="new-titles">
			<For each={props.titles}>
				{(title) => (
					<NewTitleCard
						title={title}
						worn={worn() === title}
						saving={saving()}
						failed={failed() === title}
						onWear={() => void wear(title)}
					/>
				)}
			</For>
		</div>
	)
}
