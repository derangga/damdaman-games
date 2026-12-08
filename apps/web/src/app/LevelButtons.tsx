import { levels } from "../match/bot"
import type { Level } from "../match/bot"
import { levelName } from "../match/bot-source"
import { Button } from "../ui/Button"

/** One button per computer level, easiest first. The lobby and the tutorial's end use it to start a game. */
export const LevelButtons = ({ onPick }: { onPick: (level: Level) => void }) => (
	<>
		{levels.map((level) => (
			<Button.Slate key={level} onClick={() => onPick(level)}>
				{levelName(level)}
			</Button.Slate>
		))}
	</>
)
