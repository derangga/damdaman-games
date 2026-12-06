import type { Seat } from "@damdaman/engine"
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
		<h2 id="moves-title">Moves</h2>
		{moves.length === 0 ? (
			<p className="moves-empty">No moves yet.</p>
		) : (
			<ol>
				{recentMoves(moves).map((move) => (
					<li key={move.n}>
						<span className="num">{move.n}</span>
						<span className="moves-who">{move.seat === you ? "You" : names[move.seat]}</span>
						<span className="num">
							{move.text}
							{move.missed && <span className="moves-note">missed a capture</span>}
						</span>
					</li>
				))}
			</ol>
		)}
	</section>
)
