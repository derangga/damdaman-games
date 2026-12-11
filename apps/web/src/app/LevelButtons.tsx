import { For } from "solid-js"
import { levels } from "../match/bot"
import type { Level } from "../match/bot"
import { levelName } from "../match/bot-source"
import { Button } from "../ui/Button"

export const LevelButtons = (props: { onPick: (level: Level) => void }) => (
	<For each={levels}>
		{(level) => <Button.Slate onClick={() => props.onPick(level)}>{levelName(level)}</Button.Slate>}
	</For>
)
