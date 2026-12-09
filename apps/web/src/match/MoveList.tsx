import type { Seat } from "@damdaman/engine"
import { For, Show } from "solid-js"
import { m } from "../paraglide/messages.js"
import { recentMoves } from "./moves"
import type { MoveEntry } from "./moves"

/** The last moves this client has seen, newest first. `you` is the player's own seat, null on one screen. */
export const MoveList = (props: {
	moves: ReadonlyArray<MoveEntry>
	you: Seat | null
	names: Readonly<Record<Seat, string>>
}) => (
	<section class="moves" aria-labelledby="moves-title">
		<h2 id="moves-title">{m.moves_title()}</h2>
		<Show when={props.moves.length > 0} fallback={<p class="moves-empty">{m.moves_empty()}</p>}>
			<ol>
				<For each={recentMoves(props.moves)}>
					{(move) => (
						<li>
							<span class="num">{move.n}</span>
							<span class="moves-who">
								{move.seat === props.you ? m.common_you() : props.names[move.seat]}
							</span>
							<span class="num">
								{move.text}
								<Show when={move.missed}>
									<span class="moves-note">{m.moves_missed()}</span>
								</Show>
							</span>
						</li>
					)}
				</For>
			</ol>
		</Show>
	</section>
)
