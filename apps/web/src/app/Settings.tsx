import { Schema } from "effect"
import { Username } from "@damdaman/protocol"
import { useAtom } from "@effect/atom-react"
import { THEME_IDS } from "@damdaman/renderer"
import type { BoardTheme, StoneStyle } from "@damdaman/renderer"
import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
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
		strokeWidth="3"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		<path d="M5 12.5 10 17.5 19 7" />
	</svg>
)

const Switch = ({
	label,
	checked,
	onChange,
	disabled = false,
}: {
	label: string
	checked: boolean
	onChange: (value: boolean) => void
	disabled?: boolean
}) => (
	<label className="settings-switch">
		{label}
		<input
			type="checkbox"
			role="switch"
			aria-checked={checked}
			checked={checked}
			disabled={disabled}
			onChange={(event) => onChange(event.target.checked)}
		/>
		<span className="settings-track" aria-hidden="true" />
	</label>
)

const Slider = ({
	label,
	value,
	onChange,
}: {
	label: string
	/** 0 to 1. */
	value: number
	onChange: (value: number) => void
}) => {
	const percent = Math.round(value * 100)
	return (
		<label className="settings-slider">
			<span className="settings-slider-head">
				{label}
				<span className="settings-percent">{percent}%</span>
			</span>
			<input
				type="range"
				min={0}
				max={100}
				step={1}
				value={percent}
				aria-valuetext={`${percent}%`}
				onChange={(event) => onChange(Number(event.target.value) / 100)}
			/>
		</label>
	)
}

/**
 * Invite notifications. The switch is the player's choice on this device. The browser's permission decides the rest,
 * and a page can neither take it back nor ask again once it is denied. Hidden where the browser has no Notification API.
 */
const Notifications = ({
	enabled,
	onChange,
}: {
	enabled: boolean
	onChange: (value: boolean) => void
}) => {
	const [permission, setPermission] = useState(notificationPermission)
	if (permission === null) {
		return null
	}
	return (
		<section className="settings-block" aria-labelledby="settings-notify-heading">
			<h2 id="settings-notify-heading" className="settings-heading">
				{m.settings_notifications()}
			</h2>
			<div className="settings-card">
				<Switch
					label={m.settings_notify_invites()}
					checked={enabled && permission !== "denied"}
					disabled={permission === "denied"}
					onChange={onChange}
				/>
				{permission === "default" && (
					<Button.Slate
						onClick={() => {
							onChange(true)
							// A refused or closed prompt leaves the permission as it was, and the button stays.
							void Notification.requestPermission().then(() =>
								setPermission(notificationPermission()),
							)
						}}
					>
						{m.settings_notify_allow()}
					</Button.Slate>
				)}
				{permission === "denied" && <p className="settings-note">{m.settings_notify_denied()}</p>}
			</div>
		</section>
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
const UsernameField = ({
	username,
	onSaved,
}: {
	username: string | null
	onSaved: (username: Username) => void
}) => {
	const [draft, setDraft] = useState(username ?? "")
	const [shown, setShown] = useState(false)
	const [state, setState] = useState<UsernameState>("idle")
	const valid = isUsername(draft)
	const changed = draft !== (username ?? "")
	const formatError = shown && draft !== "" && !valid
	const problem = formatError || state === "taken" || state === "failed"
	const note = usernameNote(formatError, state)

	const save = async (event?: FormEvent) => {
		event?.preventDefault()
		setShown(true)
		if (!valid || !changed || state === "saving") {
			return
		}
		setState("saving")
		const result = await setUsername(draft)
		if (result === "saved") {
			onSaved(draft)
		}
		setState(result)
	}

	return (
		<form className="settings-username" onSubmit={(event) => void save(event)}>
			<label className="settings-username-label" htmlFor="settings-username">
				{m.settings_username()}
			</label>
			<div className="settings-username-row">
				<input
					id="settings-username"
					className="settings-username-input"
					value={draft}
					autoCapitalize="none"
					autoComplete="off"
					autoCorrect="off"
					spellCheck={false}
					aria-invalid={formatError || state === "taken"}
					aria-describedby="settings-username-note"
					onChange={(event) => {
						setDraft(event.target.value.toLowerCase())
						setState("idle")
					}}
					onBlur={() => setShown(true)}
				/>
				<Button.Slate
					disabled={!valid || !changed || state === "saving"}
					onClick={() => void save()}
				>
					{state === "saving" ? m.settings_username_saving() : m.settings_username_save()}
				</Button.Slate>
			</div>
			{/* Live, so a screen reader hears the answer to Save and the format error. */}
			<p
				id="settings-username-note"
				className={
					problem ? "settings-username-note settings-username-problem" : "settings-username-note"
				}
				aria-live="polite"
			>
				{note}
			</p>
		</form>
	)
}

/** Theme, stones and sound, saved on this device as they change, and sign out. Nothing here is sent to the opponent. */
export const Settings = () => {
	const navigate = useNavigate()
	const [settings, setSettings] = useAtom(settingsAtom)
	const change = (patch: Partial<SettingsValue>) =>
		setSettings((previous) => ({ ...previous, ...patch }))
	const [busy, setBusy] = useState(false)
	const [failed, setFailed] = useState(false)

	// The name beside Sign out. A failed fetch leaves just the button.
	const [me, setMe] = useState<Me | null>(null)
	useEffect(() => {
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
	}, [])

	// Sign out and Delete account ask first, so a stray tap does not end the session or the account.
	const confirm = useRef<HTMLDialogElement>(null)
	const confirmDelete = useRef<HTMLDialogElement>(null)
	const [deleteProblem, setDeleteProblem] = useState<"in_match" | "failed" | null>(null)

	const alert = useRef<HTMLParagraphElement>(null)
	const deleteAlert = useRef<HTMLParagraphElement>(null)
	useEffect(() => {
		if (failed) {
			alert.current?.focus()
		}
	}, [failed])
	useEffect(() => {
		if (deleteProblem !== null) {
			deleteAlert.current?.focus()
		}
	}, [deleteProblem])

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
	const [deleting, setDeleting] = useState(false)
	const removeAccount = async () => {
		setBusy(true)
		setDeleting(true)
		setDeleteProblem(null)
		const result = await deleteAccount()
		setBusy(false)
		setDeleting(false)
		confirmDelete.current?.close()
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
		<div className="settings">
			<h1>{m.nav_settings()}</h1>
			<BoardPreview theme={settings.theme} stoneStyle={settings.stoneStyle} />
			<div className="settings-main">
				<fieldset className="settings-group">
					<legend>{m.settings_theme_legend()}</legend>
					<div className="settings-themes">
						{THEME_IDS.map((id) => (
							<label key={id} className="settings-theme">
								<input
									type="radio"
									name="theme"
									checked={settings.theme === id}
									onChange={() => change({ theme: id })}
								/>
								<span className="settings-thumb" aria-hidden="true">
									<MiniBoard mode={16} theme={id} className="settings-thumb-board" />
								</span>
								<span className="settings-theme-label">{THEME_LABELS[id]()}</span>
								<span className="settings-theme-check" aria-hidden="true">
									<Check />
								</span>
							</label>
						))}
					</div>
				</fieldset>
				<Switch
					label={m.settings_random_theme()}
					checked={settings.randomTheme}
					onChange={(randomTheme) => change({ randomTheme })}
				/>
				<fieldset className="settings-group">
					<legend>{m.settings_stones()}</legend>
					<div className="settings-styles">
						{STONE_STYLES.map(({ style, label }) => (
							<label key={style} className="settings-style">
								<input
									type="radio"
									name="stone-style"
									checked={settings.stoneStyle === style}
									onChange={() => change({ stoneStyle: style })}
								/>
								<Check />
								{label()}
							</label>
						))}
					</div>
				</fieldset>
				<section className="settings-block" aria-labelledby="settings-sound-heading">
					<h2 id="settings-sound-heading" className="settings-heading">
						{m.settings_sound()}
					</h2>
					<div className="settings-sound">
						<Slider
							label={m.settings_sound_effects()}
							value={settings.effectsVolume}
							onChange={(effectsVolume) => change({ effectsVolume })}
						/>
						<Slider
							label={m.settings_music()}
							value={settings.musicVolume}
							onChange={(musicVolume) => change({ musicVolume })}
						/>
						<Switch
							label={m.settings_mute()}
							checked={settings.muted}
							onChange={(muted) => change({ muted })}
						/>
					</div>
				</section>
				<Notifications
					enabled={settings.inviteNotifications}
					onChange={(inviteNotifications) => change({ inviteNotifications })}
				/>
				<section className="settings-block" aria-labelledby="settings-language-heading">
					<h2 id="settings-language-heading" className="settings-heading">
						{m.language_label()}
					</h2>
					<LanguageSwitch />
				</section>
				<section className="settings-block" aria-labelledby="settings-about-heading">
					<h2 id="settings-about-heading" className="settings-heading">
						{m.settings_about()}
					</h2>
					<ul className="settings-about">
						{ABOUT_LINKS.map(({ to, label }) => (
							<li key={to}>
								<Link to={to}>{label()}</Link>
							</li>
						))}
					</ul>
				</section>
				<section className="settings-block" aria-labelledby="settings-account-heading">
					<h2 id="settings-account-heading" className="settings-heading">
						{m.settings_account()}
					</h2>
					<div className="settings-account">
						{me && (
							<>
								<Avatar name={me.name} />
								<span className="settings-account-who">
									<span className="settings-account-name">{me.name}</span>
									{me.provider && (
										<span className="settings-account-provider">
											{m.settings_signed_in_with({ provider: PROVIDER_LABELS[me.provider] })}
										</span>
									)}
								</span>
							</>
						)}
						<Button.Slate disabled={busy} onClick={() => confirm.current?.showModal()}>
							{m.settings_sign_out()}
						</Button.Slate>
					</div>
					{me && (
						<UsernameField
							username={me.username}
							onSaved={(username) => setMe((previous) => previous && { ...previous, username })}
						/>
					)}
					{failed && (
						<p ref={alert} tabIndex={-1} role="alert">
							{m.settings_sign_out_failed()}
						</p>
					)}
					<div className="settings-delete">
						<span className="settings-delete-text">
							<span className="settings-delete-name">{m.settings_delete()}</span>
							<span className="settings-delete-hint">{m.settings_delete_hint()}</span>
						</span>
						<Button.Slate
							disabled={busy}
							aria-label={m.settings_delete()}
							onClick={() => confirmDelete.current?.showModal()}
						>
							{m.settings_delete_button()}
						</Button.Slate>
					</div>
					{deleteProblem !== null && (
						<p ref={deleteAlert} tabIndex={-1} role="alert">
							{deleteProblem === "in_match"
								? m.settings_delete_in_match()
								: m.settings_delete_failed()}
						</p>
					)}
				</section>
			</div>
			{/* A modal: Escape closes it, Tab stays inside, and focus goes back to Sign out. */}
			<dialog
				ref={confirm}
				className="settings-confirm"
				aria-labelledby="settings-confirm-title"
				aria-describedby="settings-confirm-body"
			>
				<h2 id="settings-confirm-title">{m.settings_sign_out_title()}</h2>
				<p id="settings-confirm-body">{m.settings_sign_out_body()}</p>
				<div className="settings-confirm-buttons">
					{/* Focus starts on the safe choice, so a stray Enter keeps the session. */}
					<Button.Paper autoFocus onClick={() => confirm.current?.close()}>
						{m.settings_stay_signed_in()}
					</Button.Paper>
					<Button.Slate
						onClick={() => {
							confirm.current?.close()
							void signOut()
						}}
					>
						{m.settings_sign_out()}
					</Button.Slate>
				</div>
			</dialog>
			<dialog
				ref={confirmDelete}
				className="settings-confirm settings-confirm-long"
				aria-busy={deleting}
				onCancel={(event) => {
					if (deleting) {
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
					<p className="settings-confirm-warning">{m.settings_delete_undo()}</p>
				</div>
				<div className="settings-confirm-buttons">
					{/* Focus starts on the safe choice, so a stray Enter keeps the account. */}
					<Button.Paper
						autoFocus
						disabled={deleting}
						onClick={() => confirmDelete.current?.close()}
					>
						{m.button_cancel()}
					</Button.Paper>
					<Button.Danger disabled={deleting} onClick={() => void removeAccount()}>
						{deleting ? m.settings_deleting() : m.settings_delete_button()}
					</Button.Danger>
				</div>
			</dialog>
		</div>
	)
}
