import type { Api, Title } from "@damdaman/protocol"
import { For, Match, Show, Switch } from "solid-js"
import { AsyncData, dataOf } from "../net/async-data"
import { m } from "../paraglide/messages.js"
import { TITLE_NAMES } from "../titles/names"
import { TITLE_HOWS } from "../titles/NewTitles"
import { TitlePlate } from "../titles/TitlePlate"
import { useTitles } from "../titles/use-titles"
import type { TitlesList as Titles } from "../titles/use-titles"
import { Button } from "../ui/Button"
import { LockIcon } from "../ui/icons"
import { SubHeader } from "./settings-parts"
import "./settings.css"
import "../titles/titles.css"

const GROUPS: ReadonlyArray<{ name: () => string; titles: ReadonlyArray<Title> }> = [
	{ name: m.titles_group_computer, titles: ["tuyul", "buto", "rahwana"] },
	{
		name: m.titles_group_players,
		titles: ["jago", "pendekar", "senopati", "mahapatih", "cakrawarti"],
	},
	{ name: m.titles_group_style, titles: ["juru-kunci", "tiga-jurus", "kebal"] },
]

const Row = (props: {
	title: Title
	titles: Api.Titles
	saving: boolean
	onWear: (title: Title) => void
}) => {
	const unlocked = () => props.titles.unlocked.some((each) => each.title === props.title)
	return (
		<li class="titles-row">
			<div class="titles-info">
				<div class="titles-plate" data-locked={unlocked() ? "false" : "true"}>
					<TitlePlate title={props.title} scale={0.55} />
				</div>
				<p>{TITLE_HOWS[props.title]()}</p>
			</div>
			<span class="titles-side">
				<Switch
					fallback={
						<>
							<LockIcon size={22} />
							<span class="sr-only">{m.titles_locked()}</span>
						</>
					}
				>
					<Match when={props.titles.wearing === props.title}>
						<span class="titles-wearing">{m.titles_wearing()}</span>
					</Match>
					<Match when={unlocked()}>
						<Button.Slate
							aria-label={m.titles_wear_named({ title: TITLE_NAMES[props.title] })}
							disabled={props.saving}
							onClick={() => props.onWear(props.title)}
						>
							{m.titles_wear()}
						</Button.Slate>
					</Match>
				</Switch>
			</span>
		</li>
	)
}

const TitlesList = (props: {
	titles: Api.Titles
	saving: boolean
	failed: boolean
	onWear: (title: Title | null) => void
}) => (
	<div class="titles">
		<section class="titles-worn" tabindex={-1}>
			<Show
				when={props.titles.wearing}
				fallback={
					<p>{props.titles.unlocked.length === 0 ? m.titles_none_yet() : m.titles_none_worn()}</p>
				}
			>
				{(wearing) => (
					<>
						<p>{m.titles_worn()}</p>
						<div class="titles-worn-plate">
							<TitlePlate title={wearing()} scale={0.8} />
						</div>
						<Button.Slate disabled={props.saving} onClick={() => props.onWear(null)}>
							{m.titles_take_off()}
						</Button.Slate>
					</>
				)}
			</Show>
		</section>
		<For each={GROUPS}>
			{(group) => (
				<section class="titles-group">
					<h2>{group.name()}</h2>
					<ul>
						<For each={group.titles}>
							{(title) => (
								<Row
									title={title}
									titles={props.titles}
									saving={props.saving}
									onWear={props.onWear}
								/>
							)}
						</For>
					</ul>
				</section>
			)}
		</For>
		<p class="titles-rule">{m.titles_min_turns()}</p>
		<Show when={props.failed}>
			<p class="titles-problem" role="alert">
				{m.titles_wear_failed()}
			</p>
		</Show>
	</div>
)

export const TitlesView = (props: {
	list: Titles
	saving: boolean
	failed: boolean
	onWear: (title: Title | null) => void
	onRetry: () => void
}) => (
	<>
		<Show when={AsyncData.$is("Stale")(props.list)}>
			<div class="titles-stale" role="alert">
				<p>{m.titles_stale()}</p>
				<Button.Slate onClick={() => props.onRetry()}>{m.titles_retry()}</Button.Slate>
			</div>
		</Show>
		<Switch
			fallback={
				<div class="titles-loading" aria-busy="true">
					<p>{m.titles_loading()}</p>
				</div>
			}
		>
			<Match when={AsyncData.$is("Failure")(props.list)}>
				<div class="titles-failed" role="alert">
					<p>{m.titles_failed()}</p>
					<Button.Slate onClick={() => props.onRetry()}>{m.titles_retry()}</Button.Slate>
				</div>
			</Match>
			<Match when={dataOf(props.list)}>
				{(titles) => (
					<TitlesList
						titles={titles()}
						saving={props.saving}
						failed={props.failed}
						onWear={props.onWear}
					/>
				)}
			</Match>
		</Switch>
	</>
)

export const SettingsTitles = () => {
	const titles = useTitles()

	let page: HTMLDivElement | undefined
	const wear = async (title: Title | null) => {
		if ((await titles.wear(title)) === "worn") {
			// The pressed button is gone. No scroll, so the list stays where the player was.
			requestAnimationFrame(() =>
				page?.querySelector<HTMLElement>(".titles-worn")?.focus({ preventScroll: true }),
			)
		}
	}

	return (
		<div ref={(node) => (page = node)} class="settings">
			<SubHeader route="settingsTitles" />
			<TitlesView
				list={titles.state().list}
				saving={titles.state().saving}
				failed={titles.state().failed}
				onWear={(title) => void wear(title)}
				onRetry={titles.retry}
			/>
		</div>
	)
}
