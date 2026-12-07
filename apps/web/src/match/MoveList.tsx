import type { Seat } from "@damdaman/engine"
import { m } from "../paraglide/messages.js"
import { recentMoves } from "./moves"
import type { MoveEntry } from "./moves"

/** The last moves this client has seen, newest first. `you` is the player's own seat, null on one screen. */
export const MoveList = ({
	moves,
	you,
	names,
}: {
	moves: ReadonlyArray<MoveEntry>
	you: Seat | null
	names: Readonly<Record<Seat, string>>
}) => (
	<section className="moves" aria-labelledby="moves-title">
		<h2 id="moves-title">{m.moves_title()}</h2>
		{moves.length === 0 ? (
			<p className="moves-empty">{m.moves_empty()}</p>
		) : (
			<ol>
				{recentMoves(moves).map((move) => (
					<li key={move.n}>
						<span className="num">{move.n}</span>
						<span className="moves-who">
							{move.seat === you ? m.common_you() : names[move.seat]}
						</span>
						<span className="num">
							{move.text}
							{move.missed && <span className="moves-note">{m.moves_missed()}</span>}
						</span>
					</li>
				))}
			</ol>
		)}
	</section>
)
