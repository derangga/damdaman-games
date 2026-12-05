# Phase 0 decisions: Dam-daman

Phase 0 (design) is complete. Phase 1 builds on these decisions.

## Deliverables

- Rules sheet: [rules.md](../game/rules.md), from the [Claude Doc](https://claude.ai/artifact/WMjBJQfvAWmYZR6jua4ebE) (agreed)
- User flow and states (Claude Whiteboard): https://claude.ai/artifact/TScqDeT99xB2Za2C3cEZKx (agreed)
- Screens, phone and desktop (Claude Design): https://claude.ai/artifact/9BjJXvm4D8jS23t5WenzgY (agreed). Source files: [design/screens](../design/screens)
- Visual direction: themes, stones, tokens (Claude Design): https://claude.ai/artifact/DjRZvbGnpEZLTZtDDcfnLJ (agreed). Source files: [design/visual-direction](../design/visual-direction)
- Motion and sound notes: [motion-and-sound.md](../game/motion-and-sound.md), from the [Claude Doc](https://claude.ai/artifact/LiGVu3rbsqUAHbJTZeM1Ek)
- Design tokens: `tokens.css`, for `apps/web/tokens.css`

## Rules

- `backwardMove` defaults to false. Captures may still go backward.
- The puncak is the far middle point of the triangle (2,0 or 2,8).
- The DAM button lights up whenever DAM can be called.
- Each turn has 30 seconds. Running out loses the match.
- Presets: Klasik, Wajib makan, Raja terbang. The queue offers presets only; invites may use custom options.

## Flow

- An invite lasts 60 seconds.
- A player who is queued or in a match gets no invites. The sender sees that they are busy.
- A player has 60 seconds to reconnect before losing. Their turn clock keeps running.
- A rematch happens if both players press Rematch within 15 seconds.

## Look

- UI palette: Layangan. Sky blue `#1E66E0` ground, `#1652B8` cards, `#11449E` raised cards, white text, `#E6F0FF` secondary text, sun yellow `#FFD60A` for the turn and jump path, kite red `#FF5A36` for DAM, white for Play. The blue was deepened from `#2F80ED` so text passes WCAG AA.
- Typeface: Fredoka.
- Buttons: chunky game buttons with a 5 px bottom edge that press down 4 px. Undo is icon only. DAM shows a ×3 badge, Play a capture badge. Link hover color never applies to buttons.
- Player card: one timer ring with the seconds left; the waiting player shows "Waiting".
- Stones: the opponent has solid red stones, the player has white stones with a navy ring and dot. Kings carry a crown. Stone styles: Glossy, Paper, or Random.
- Board themes: six. Toy board, Kite paper, Cement and chalk, Carved teak, Dry sand, Retro terrazzo. Each player picks their own.
- Win celebration: the player's stone is crowned while stones and sparks burst out. Landing boards float gently.
- Interaction polish follows Emil Kowalski's design engineering rules: press feedback, hover only on mouse devices, reduced-motion support, tabular numbers, mobile-native fixes.

## Motion and sound

- Step 200 ms, capture hop 260 ms, lift 140 ms, land 100 ms. A two-jump turn plays in about 700 ms.
- Each extra jump raises the capture sound by one semitone.
- With reduce motion on, slides and hops become 120 ms crossfades; sounds still play.
