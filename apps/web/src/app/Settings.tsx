import { Schema } from "effect"
import { Username } from "@damdaman/protocol"
import { useAtom } from "@effect/atom-solid"
import { THEME_IDS } from "@damdaman/renderer"
import type { BoardTheme, StoneStyle } from "@damdaman/renderer"
import { createEffect, createSignal, For, onSettled, Show } from "solid-js"
import { closeAudio } from "../audio/engine"
import { deleteAccount, fetchMe, logout, markAccountDeleted, setUsername } from "../auth/api"
import type { Me } from "../auth/api"
import { disconnectLobby } from "../lobby/store"
import { m } from "../paraglide/messages.js"
import { notificationPermission } from "../pwa/notify"
import { BoardPreview } from "../settings/BoardPreview"
import { settingsAtom } from "../settings/settings"
import type { Settings as SettingsValue } from "../settings/settings"
import { Button } from "../ui/Button"
import { LanguageSwitch } from "../ui/LanguageSwitch"
import { MiniBoard } from "../ui/MiniBoard"
import { Avatar } from "./Avatar"
import { Link } from "./Link"
import { useNavigate } from "./router"
import type { Route } from "./router"
import "./settings.css"

const STONE_STYLES: ReadonlyArray<{ style: StoneStyle; label: () => string }> = [
	{ style: "glossy", label: m.settings_stone_glossy },
	{ style: "paper", label: m.settings_stone_paper },
	{ style: "random", label: m.settings_stone_random },
]

/** The renderer names its themes in English, so the screen names them from the messages. */
const THEME_LABELS: Record<BoardTheme, () => string> = {
	toy: m.settings_theme_toy,
	kite: m.settings_theme_kite,
	cement: m.settings_theme_cement,
	teak: m.settings_theme_teak,
	sand: m.settings_theme_sand,
	terrazzo: m.settings_theme_terrazzo,
}

/** The pages about the game, one link each. A new page adds one entry here. `label` is a message: call it. */
export const ABOUT_LINKS: ReadonlyArray<{ to: Route; label: () => string }> = [
	{ to: "rules", label: m.rules_link },
	{ to: "privacy", label: m.title_privacy },
]

const PROVIDER_LABELS = { google: "Google", github: "GitHub" } as const

const Check = () => (
	<svg
		width="18"
		height="18"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="3"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M5 12.5 10 17.5 19 7" />
	</svg>
)

const Switch = (props: {
	label: string
	checked: boolean
	onChange: (value: boolean) => void
	disabled?: boolean
}) => (
	<label class="settings-switch">
		{props.label}
		<input
			type="checkbox"
			role="switch"
			aria-checked={props.checked ? "true" : "false"}
			checked={props.checked}
			disabled={props.disabled ?? false}
			onChange={(event) => props.onChange(event.currentTarget.checked)}
		/>
		<span class="settings-track" aria-hidden="true" />
	</label>
)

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
					<Switch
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

const isUsername = Schema.is(Username)

type UsernameState = "idle" | "saving" | "saved" | "taken" | "failed"

/** The one line under the field: the format error first, then the server's answer, else the hint. */
const usernameNote = (formatError: boolean, state: UsernameState) => {
	if (formatError) {
		return m.settings_username_invalid()
	}
	if (state === "taken") {
		return m.settings_username_taken()
	}
	if (state === "failed") {
		return m.settings_username_failed()
	}
	return state === "saved" ? m.settings_username_saved() : m.settings_username_hint()
}

/**
 * The username, saved with its own button because a name is not a setting to flip: the server checks it, and another
 * player may hold it. The text is lowercased as it is typed, since a username has no capitals. The format error shows
 * after the field loses focus or on Save, never while the player is still typing "ab" on the way to "abc", and it goes
 * as soon as the text is valid. A name the server refuses shows its own message.
 */
const UsernameField = (props: {
	username: string | null
	onSaved: (username: Username) => void
}) => {
	const [draft, setDraft] = createSignal(() => props.username ?? "")
	const [shown, setShown] = createSignal(false)
	const [state, setState] = createSignal<UsernameState>("idle")
	const valid = () => isUsername(draft())
	const changed = () => draft() !== (props.username ?? "")
	const formatError = () => shown() && draft() !== "" && !valid()
	const problem = () => formatError() || state() === "taken" || state() === "failed"

	const save = async (event?: Event) => {
		event?.preventDefault()
		setShown(true)
		const text = draft()
		if (!isUsername(text) || !changed() || state() === "saving") {
			return
		}
		setState("saving")
		const result = await setUsername(text)
		if (result === "saved") {
			props.onSaved(text)
		}
		setState(result)
	}

	return (
		<form class="settings-username" onSubmit={(event) => void save(event)}>
			<label class="settings-username-label" for="settings-username">
				{m.settings_username()}
			</label>
			<div class="settings-username-row">
				<input
					id="settings-username"
					class="settings-username-input"
					value={draft()}
					autocapitalize="none"
					autocomplete="off"
					autocorrect="off"
					spellcheck="false"
					aria-invalid={formatError() || state() === "taken" ? "true" : "false"}
					aria-describedby="settings-username-note"
					onInput={(event) => {
						const next = event.currentTarget.value.toLowerCase()
						// Write it back: a lowercase value equal to the signal would not touch the field.
						event.currentTarget.value = next
						setDraft(next)
						setState("idle")
					}}
					onBlur={() => setShown(true)}
				/>
				<Button.Slate
					disabled={!valid() || !changed() || state() === "saving"}
					onClick={() => void save()}
				>
					{state() === "saving" ? m.settings_username_saving() : m.settings_username_save()}
				</Button.Slate>
			</div>
			{/* Live, so a screen reader hears the answer to Save and the format error. */}
			<p
				id="settings-username-note"
				class={
					problem() ? "settings-username-note settings-username-problem" : "settings-username-note"
				}
				aria-live="polite"
			>
				{usernameNote(formatError(), state())}
			</p>
		</form>
	)
}

/** Theme, stones and sound, saved on this device as they change, and sign out. Nothing here is sent to the opponent. */
export const Settings = () => {
	const navigate = useNavigate()
	const [settings, setSettings] = useAtom(() => settingsAtom)
	const change = (patch: Partial<SettingsValue>) =>
		setSettings((previous) => ({ ...previous, ...patch }))
	const [busy, setBusy] = createSignal(false)
	const [failed, setFailed] = createSignal(false)

	// The name beside Sign out. A failed fetch leaves just the button.
	const [me, setMe] = createSignal<Me | null>(null)
	onSettled(() => {
		let live = true
		void fetchMe()
			.then((value) => {
				if (live) {
					setMe(value)
				}
			})
			.catch(() => {
				if (live) {
					setMe(null)
				}
			})
		return () => {
			live = false
		}
	})

	// Sign out and Delete account ask first, so a stray tap does not end the session or the account.
	let signOutDialog: HTMLDialogElement | undefined
	let deleteDialog: HTMLDialogElement | undefined
	const [deleteProblem, setDeleteProblem] = createSignal<"in_match" | "failed" | null>(null)

	let alertText: HTMLParagraphElement | undefined
	let deleteAlertText: HTMLParagraphElement | undefined
	createEffect(failed, (isFailed) => {
		if (isFailed) {
			alertText?.focus()
		}
	})
	createEffect(deleteProblem, (problem) => {
		if (problem !== null) {
			deleteAlertText?.focus()
		}
	})

	const signOut = async () => {
		setBusy(true)
		setFailed(false)
		const ok = await logout()
		setBusy(false)
		if (ok) {
			// Close the lobby socket, or it stays open on the old session.
			disconnectLobby()
			// The audio context ends with the session. The next tap opens a new one.
			closeAudio()
			// Replace, so Back does not return to a screen that needs a session.
			navigate("landing", { replace: true })
		} else {
			setFailed(true)
		}
	}

	// The dialog stays open while the request runs, so the press is answered at once and Escape cannot hide it.
	const [deleting, setDeleting] = createSignal(false)
	const removeAccount = async () => {
		setBusy(true)
		setDeleting(true)
		setDeleteProblem(null)
		const result = await deleteAccount()
		setBusy(false)
		setDeleting(false)
		deleteDialog?.close()
		if (result === "deleted") {
			// Like sign out: the session is gone, so close the lobby socket and the audio context.
			disconnectLobby()
			closeAudio()
			markAccountDeleted()
			navigate("landing", { replace: true })
		} else {
			setDeleteProblem(result)
		}
	}

	return (
		<div class="settings">
			<h1>{m.nav_settings()}</h1>
			<BoardPreview theme={settings().theme} stoneStyle={settings().stoneStyle} />
			<div class="settings-main">
				<fieldset class="settings-group">
					<legend>{m.settings_theme_legend()}</legend>
					<div class="settings-themes">
						<For each={THEME_IDS}>
							{(id) => (
								<label class="settings-theme">
									<input
										type="radio"
										name="theme"
										checked={settings().theme === id}
										onChange={() => change({ theme: id })}
									/>
									<span class="settings-thumb" aria-hidden="true">
										<MiniBoard mode={16} theme={id} class="settings-thumb-board" />
									</span>
									<span class="settings-theme-label">{THEME_LABELS[id]()}</span>
									<span class="settings-theme-check" aria-hidden="true">
										<Check />
									</span>
								</label>
							)}
						</For>
					</div>
				</fieldset>
				<Switch
					label={m.settings_random_theme()}
					checked={settings().randomTheme}
					onChange={(randomTheme) => change({ randomTheme })}
				/>
				<fieldset class="settings-group">
					<legend>{m.settings_stones()}</legend>
					<div class="settings-styles">
						<For each={STONE_STYLES}>
							{(item) => (
								<label class="settings-style">
									<input
										type="radio"
										name="stone-style"
										checked={settings().stoneStyle === item.style}
										onChange={() => change({ stoneStyle: item.style })}
									/>
									<Check />
									{item.label()}
								</label>
							)}
						</For>
					</div>
				</fieldset>
				<section class="settings-block" aria-labelledby="settings-sound-heading">
					<h2 id="settings-sound-heading" class="settings-heading">
						{m.settings_sound()}
					</h2>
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
						<Switch
							label={m.settings_mute()}
							checked={settings().muted}
							onChange={(muted) => change({ muted })}
						/>
					</div>
				</section>
				<Notifications
					enabled={settings().inviteNotifications}
					onChange={(inviteNotifications) => change({ inviteNotifications })}
				/>
				<section class="settings-block" aria-labelledby="settings-language-heading">
					<h2 id="settings-language-heading" class="settings-heading">
						{m.language_label()}
					</h2>
					<LanguageSwitch />
				</section>
				<section class="settings-block" aria-labelledby="settings-about-heading">
					<h2 id="settings-about-heading" class="settings-heading">
						{m.settings_about()}
					</h2>
					<ul class="settings-about">
						<For each={ABOUT_LINKS}>
							{(item) => (
								<li>
									<Link to={item.to}>{item.label()}</Link>
								</li>
							)}
						</For>
					</ul>
				</section>
				<section class="settings-block" aria-labelledby="settings-account-heading">
					<h2 id="settings-account-heading" class="settings-heading">
						{m.settings_account()}
					</h2>
					<div class="settings-account">
						<Show when={me()}>
							{(current) => (
								<>
									<Avatar name={current().name} />
									<span class="settings-account-who">
										<span class="settings-account-name">{current().name}</span>
										<Show when={current().provider}>
											{(provider) => (
												<span class="settings-account-provider">
													{m.settings_signed_in_with({ provider: PROVIDER_LABELS[provider()] })}
												</span>
											)}
										</Show>
									</span>
								</>
							)}
						</Show>
						<Button.Slate disabled={busy()} onClick={() => signOutDialog?.showModal()}>
							{m.settings_sign_out()}
						</Button.Slate>
					</div>
					<Show when={me()}>
						{(current) => (
							<UsernameField
								username={current().username}
								onSaved={(username) => setMe((previous) => previous && { ...previous, username })}
							/>
						)}
					</Show>
					<Show when={failed()}>
						<p ref={(node) => (alertText = node)} tabindex={-1} role="alert">
							{m.settings_sign_out_failed()}
						</p>
					</Show>
					<div class="settings-delete">
						<span class="settings-delete-text">
							<span class="settings-delete-name">{m.settings_delete()}</span>
							<span class="settings-delete-hint">{m.settings_delete_hint()}</span>
						</span>
						<Button.Slate
							disabled={busy()}
							aria-label={m.settings_delete()}
							onClick={() => deleteDialog?.showModal()}
						>
							{m.settings_delete_button()}
						</Button.Slate>
					</div>
					<Show when={deleteProblem()}>
						{(problem) => (
							<p ref={(node) => (deleteAlertText = node)} tabindex={-1} role="alert">
								{problem() === "in_match"
									? m.settings_delete_in_match()
									: m.settings_delete_failed()}
							</p>
						)}
					</Show>
				</section>
			</div>
			{/* A modal: Escape closes it, Tab stays inside, and focus goes back to Sign out. */}
			<dialog
				ref={(node) => (signOutDialog = node)}
				class="settings-confirm"
				aria-labelledby="settings-confirm-title"
				aria-describedby="settings-confirm-body"
			>
				<h2 id="settings-confirm-title">{m.settings_sign_out_title()}</h2>
				<p id="settings-confirm-body">{m.settings_sign_out_body()}</p>
				<div class="settings-confirm-buttons">
					{/* Focus starts on the safe choice, so a stray Enter keeps the session. */}
					<Button.Paper autofocus onClick={() => signOutDialog?.close()}>
						{m.settings_stay_signed_in()}
					</Button.Paper>
					<Button.Slate
						onClick={() => {
							signOutDialog?.close()
							void signOut()
						}}
					>
						{m.settings_sign_out()}
					</Button.Slate>
				</div>
			</dialog>
			<dialog
				ref={(node) => (deleteDialog = node)}
				class="settings-confirm settings-confirm-long"
				aria-busy={deleting() ? "true" : "false"}
				onCancel={(event) => {
					if (deleting()) {
						event.preventDefault()
					}
				}}
				aria-labelledby="settings-delete-title"
				aria-describedby="settings-delete-body"
			>
				<h2 id="settings-delete-title">{m.settings_delete_title()}</h2>
				<div id="settings-delete-body">
					<p>{m.settings_delete_intro()}</p>
					<ul>
						<li>{m.settings_delete_data()}</li>
						<li>{m.settings_delete_opponents()}</li>
						<li>{m.settings_delete_again()}</li>
					</ul>
					<p class="settings-confirm-warning">{m.settings_delete_undo()}</p>
				</div>
				<div class="settings-confirm-buttons">
					{/* Focus starts on the safe choice, so a stray Enter keeps the account. */}
					<Button.Paper autofocus disabled={deleting()} onClick={() => deleteDialog?.close()}>
						{m.button_cancel()}
					</Button.Paper>
					<Button.Danger disabled={deleting()} onClick={() => void removeAccount()}>
						{deleting() ? m.settings_deleting() : m.settings_delete_button()}
					</Button.Danger>
				</div>
			</dialog>
		</div>
	)
}
