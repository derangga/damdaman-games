import { useAtom } from "@effect/atom-solid"
import { Show } from "solid-js"
import { mutedAtom } from "../audio/sound"
import { m } from "../paraglide/messages.js"

/** The header's sound button. It flips "Mute everything", the same switch as Settings. */
export const SoundToggle = () => {
	const [muted, setMuted] = useAtom(() => mutedAtom)
	return (
		<button
			type="button"
			class="icon-btn"
			aria-label={muted() ? m.match_sound_off() : m.match_sound_on()}
			aria-pressed={muted() ? "false" : "true"}
			onClick={() => setMuted(!muted())}
		>
			<svg
				width="22"
				height="22"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M4 9h4l5-4v14l-5-4H4z" />
				<Show
					when={muted()}
					fallback={
						<>
							<path d="M16.5 8.5a5 5 0 0 1 0 7" />
							<path d="M19 6a8.5 8.5 0 0 1 0 12" />
						</>
					}
				>
					<path d="m17 9 5 6m0-6-5 6" />
				</Show>
			</svg>
		</button>
	)
}
