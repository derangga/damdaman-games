import { useAtom } from "@effect/atom-solid"
import { onSettled, Show } from "solid-js"
import { takeAccountDeleted } from "../auth/api"
import { guestAtom } from "../auth/guest"
import { signInMessage, signInProblemOf } from "../auth/signin"
import type { SignInProblem } from "../auth/signin"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { LanguageSwitch } from "../ui/LanguageSwitch"
import { MiniBoard } from "../ui/MiniBoard"
import { DevSignIn } from "./DevSignIn"
import { Link } from "./Link"
import { useNavigate } from "./router"
import "./landing.css"

const GoogleMark = () => (
	<span class="landing-google" aria-hidden="true">
		G
	</span>
)

const GitHubMark = () => (
	<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
		<path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z" />
	</svg>
)

const LandingBoards = () => (
	<div class="landing-boards" aria-hidden="true">
		<div class="landing-board landing-board-kite">
			<div class="landing-drift landing-drift-b">
				<MiniBoard mode={16} theme="kite" stones />
			</div>
		</div>
		<div class="landing-board landing-board-toy">
			<div class="landing-drift landing-drift-a">
				<MiniBoard mode={16} theme="toy" stones />
			</div>
		</div>
	</div>
)

const noticeOf = (deleted: boolean, problem: SignInProblem | null): string | null => {
	if (deleted) {
		return m.landing_account_deleted()
	}
	return problem === null ? null : signInMessage(problem)
}

export const Landing = () => {
	const problem = signInProblemOf(window.location.search)
	const deleted = takeAccountDeleted()
	const notice = noticeOf(deleted, problem)
	const [guest, setGuest] = useAtom(() => guestAtom)
	const navigate = useNavigate()
	const playAsGuest = () => {
		setGuest(true)
		navigate("lobby")
	}
	// An alert already in the page is often not announced, so move focus to it.
	let alertEl: HTMLParagraphElement | undefined
	onSettled(() => {
		alertEl?.focus()
		const url = new URL(window.location.href)
		if (url.searchParams.has("signin_error")) {
			url.searchParams.delete("signin_error")
			window.history.replaceState(null, "", url)
		}
	})

	return (
		<main class="landing">
			<div class="landing-language">
				<LanguageSwitch compact />
			</div>
			<div class="landing-wordmark" aria-hidden="true">
				Dam-daman
			</div>
			<div class="landing-grid">
				<LandingBoards />
				<div class="landing-copy">
					<div class="landing-hero">
						<h1>Dam-daman</h1>
						<p class="landing-tagline">{m.landing_tagline()}</p>
						<p>
							{m.landing_intro()}
							<span class="landing-more"> {m.landing_intro_more()}</span>
						</p>
					</div>
					<div class="landing-actions">
						<Show when={notice}>
							{(text) => (
								<p
									ref={(node) => (alertEl = node)}
									tabindex={-1}
									role="alert"
									class="landing-error"
								>
									{text()}
								</p>
							)}
						</Show>
						<Button.PageLink tone="light" href="/auth/google/start">
							<GoogleMark />
							{m.landing_google()}
						</Button.PageLink>
						<Button.PageLink tone="slate" href="/auth/github/start">
							<GitHubMark />
							{m.landing_github()}
						</Button.PageLink>
						<Button.Slate onClick={playAsGuest}>
							{guest() ? m.landing_guest_continue() : m.landing_guest()}
						</Button.Slate>
						<Show when={import.meta.env.DEV}>
							<DevSignIn />
						</Show>
						<p class="landing-consent">
							{m.landing_consent()} <Link to="privacy">{m.title_privacy()}</Link>.
						</p>
						<Link to="rules" class="landing-rules">
							{m.rules_link()}
						</Link>
					</div>
				</div>
			</div>
		</main>
	)
}
