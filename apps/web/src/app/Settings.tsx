import { useAtomValue } from "@effect/atom-solid"
import { createSignal, For, Show } from "solid-js"
import type { Element } from "solid-js"
import { guestAtom } from "../auth/guest"
import { useMe } from "../auth/use-me"
import { m } from "../paraglide/messages.js"
import { RatingDialog } from "../rating/RatingDialog"
import { settingsAtom } from "../settings/settings"
import type { Settings as SettingsValue } from "../settings/settings"
import { BoardIcon, ChevronRightIcon, SpeakerIcon, TitleIcon, UserPlusIcon } from "../ui/icons"
import { LanguageSwitch } from "../ui/LanguageSwitch"
import { Avatar } from "./Avatar"
import { Link } from "./Link"
import { screens } from "./router"
import type { Route } from "./router"
import { STONE_LABELS, THEME_LABELS } from "./SettingsBoard"
import "./settings.css"

export const ABOUT_LINKS: ReadonlyArray<{ to: Route; label: () => string }> = [
	{ to: "rules", label: m.rules_link },
	{ to: "privacy", label: m.title_privacy },
]

const boardSummary = (settings: SettingsValue) => {
	const theme = settings.randomTheme ? m.settings_random_theme() : THEME_LABELS[settings.theme]()
	return `${theme}, ${STONE_LABELS[settings.stoneStyle]()}`
}

const percent = (volume: number) => Math.round(volume * 100)

const soundSummary = (settings: SettingsValue) =>
	settings.muted
		? m.settings_muted()
		: m.settings_sound_summary({
				effects: percent(settings.effectsVolume),
				music: percent(settings.musicVolume),
			})

const MenuRow = (props: { to: Route; icon: Element; detail: string }) => (
	<li>
		<Link to={props.to} class="settings-row">
			<span class="settings-row-icon">{props.icon}</span>
			<span class="settings-row-text">
				<span class="settings-row-name">{screens[props.to].title()}</span>
				<span class="settings-row-detail">{props.detail}</span>
			</span>
			<ChevronRightIcon size={20} />
		</Link>
	</li>
)

export const Settings = () => {
	const settings = useAtomValue(() => settingsAtom)
	const guest = useAtomValue(() => guestAtom)
	const { me, markRated } = useMe()
	const [rateOpen, setRateOpen] = createSignal(false)

	return (
		<div class="settings">
			<h1>{m.nav_settings()}</h1>
			<Show
				when={guest()}
				fallback={
					<Link to="settingsAccount" class="settings-row settings-profile">
						<Show
							when={me()}
							fallback={
								<span class="settings-row-text settings-row-name">{m.settings_account()}</span>
							}
						>
							{(current) => (
								<>
									<span class="sr-only">{m.settings_account()}</span>
									<Avatar name={current().name} />
									<span class="settings-row-text">
										<span class="settings-row-name">{current().name}</span>
										<Show when={current().username}>
											{(username) => <span class="settings-row-detail">@{username()}</span>}
										</Show>
									</span>
								</>
							)}
						</Show>
						<ChevronRightIcon size={20} />
					</Link>
				}
			>
				<Link to="landing" class="settings-row settings-profile">
					<span class="settings-row-icon">
						<UserPlusIcon />
					</span>
					<span class="settings-row-text settings-row-name">{m.lobby_signin_card()}</span>
					<ChevronRightIcon size={20} />
				</Link>
			</Show>
			<ul class="settings-menu">
				<MenuRow to="settingsBoard" icon={<BoardIcon />} detail={boardSummary(settings())} />
				<MenuRow to="settingsSound" icon={<SpeakerIcon />} detail={soundSummary(settings())} />
				<Show when={!guest()}>
					<MenuRow to="settingsTitles" icon={<TitleIcon />} detail={m.titles_row_detail()} />
				</Show>
			</ul>
			<section class="settings-block" aria-labelledby="settings-language-heading">
				<h2 id="settings-language-heading" class="settings-heading">
					{m.language_label()}
				</h2>
				<LanguageSwitch />
			</section>
			<section aria-labelledby="settings-about-heading">
				<h2 id="settings-about-heading" class="sr-only">
					{m.settings_about()}
				</h2>
				<ul class="settings-about">
					<For each={ABOUT_LINKS}>
						{(item) => (
							<li>
								<Link to={item.to}>
									{item.label()}
									<ChevronRightIcon size={20} />
								</Link>
							</li>
						)}
					</For>
					<Show when={me()?.rated === false}>
						<li>
							<button type="button" onClick={() => setRateOpen(true)}>
								{m.rating_row()}
								<ChevronRightIcon size={20} />
							</button>
						</li>
					</Show>
				</ul>
			</section>
			<RatingDialog
				open={rateOpen()}
				onDismiss={() => setRateOpen(false)}
				onSent={markRated}
				onDone={() => setRateOpen(false)}
			/>
		</div>
	)
}
