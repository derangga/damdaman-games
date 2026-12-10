import { useAtom } from "@effect/atom-solid"
import { createSignal, Show } from "solid-js"
import { m } from "../paraglide/messages.js"
import { notificationPermission } from "../pwa/notify"
import { settingsAtom } from "../settings/settings"
import type { Settings } from "../settings/settings"
import { Button } from "../ui/Button"
import { Toggle } from "../ui/Toggle"
import { SubHeader } from "./settings-parts"
import "./settings.css"

const Slider = (props: {
	label: string
	/** 0 to 1. */
	value: number
	onChange: (value: number) => void
}) => {
	const percent = () => Math.round(props.value * 100)
	return (
		<label class="settings-slider">
			<span class="settings-slider-head">
				{props.label}
				<span class="settings-percent">{percent()}%</span>
			</span>
			<input
				type="range"
				min={0}
				max={100}
				step={1}
				value={percent()}
				aria-valuetext={`${percent()}%`}
				onInput={(event) => props.onChange(Number(event.currentTarget.value) / 100)}
			/>
		</label>
	)
}

/**
 * Invite notifications. The switch is the player's choice on this device. The browser's permission decides the rest,
 * and a page can neither take it back nor ask again once it is denied. Hidden where the browser has no Notification API.
 */
const Notifications = (props: { enabled: boolean; onChange: (value: boolean) => void }) => {
	const [permission, setPermission] = createSignal(notificationPermission())
	return (
		<Show when={permission() !== null}>
			<section class="settings-block" aria-labelledby="settings-notify-heading">
				<h2 id="settings-notify-heading" class="settings-heading">
					{m.settings_notifications()}
				</h2>
				<div class="settings-card">
					<Toggle
						label={m.settings_notify_invites()}
						checked={props.enabled && permission() !== "denied"}
						disabled={permission() === "denied"}
						onChange={(value) => props.onChange(value)}
					/>
					<Show when={permission() === "default"}>
						<Button.Slate
							onClick={() => {
								props.onChange(true)
								// A refused or closed prompt leaves the permission as it was, and the button stays.
								void Notification.requestPermission().then(() =>
									setPermission(notificationPermission()),
								)
							}}
						>
							{m.settings_notify_allow()}
						</Button.Slate>
					</Show>
					<Show when={permission() === "denied"}>
						<p class="settings-note">{m.settings_notify_denied()}</p>
					</Show>
				</div>
			</section>
		</Show>
	)
}

/** The volumes, mute, and invite notifications. */
export const SettingsSound = () => {
	const [settings, setSettings] = useAtom(() => settingsAtom)
	const change = (patch: Partial<Settings>) =>
		setSettings((previous) => ({ ...previous, ...patch }))

	return (
		<div class="settings">
			<SubHeader route="settingsSound" />
			<div class="settings-sound">
				<Slider
					label={m.settings_sound_effects()}
					value={settings().effectsVolume}
					onChange={(effectsVolume) => change({ effectsVolume })}
				/>
				<Slider
					label={m.settings_music()}
					value={settings().musicVolume}
					onChange={(musicVolume) => change({ musicVolume })}
				/>
				<Toggle
					label={m.settings_mute()}
					checked={settings().muted}
					onChange={(muted) => change({ muted })}
				/>
			</div>
			<Notifications
				enabled={settings().inviteNotifications}
				onChange={(inviteNotifications) => change({ inviteNotifications })}
			/>
		</div>
	)
}
