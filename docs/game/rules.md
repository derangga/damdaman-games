# Dam-daman rules sheet

Copied from the [Claude Doc](https://claude.ai/artifact/WMjBJQfvAWmYZR6jua4ebE) on 5 December 2026.

Dam-daman follows the wikibooks rules (Katalog Permainan Tradisional Jawa Barat/Dam-Daman). Where that page is silent, defaults come from open-source versions, and rules that differ by region are per-match options.

## How to play

This is the short version. The game shows it, with pictures and the presets and options, on the public page `/rules` in English and Bahasa Indonesia (`apps/web/src/app/RulesPage.tsx`). The game also teaches these rules in a tutorial, four short lessons on a real board at `/tutorial`, which the lobby offers to new players. A match itself shows only a one-line hint at its start (`rulesHint`). The page and this version describe the default rules.

1. Each player has 16 stones (or 10 in the small game). The middle row starts empty.
2. Take turns. Each player has 5 minutes for the whole game, and each move adds 5 seconds. On your turn, move one stone one step along a line to an empty point. Stones move forward or sideways, never backward.
3. To capture, jump over an opponent's stone next to you and land on the empty point right behind it, on the same line. The jumped stone leaves the board.
4. If your stone can jump again after a capture, it must keep jumping in the same turn.
5. If you could capture but did not, your opponent can call DAM. They then remove 3 of your stones (the default `damPenalty`) and still take their own turn.
6. A stone that reaches the tip of your opponent's triangle becomes a king (on the 10-stone board, any point on the opponent's back row). A king slides an odd number of points in a straight line, over empty points.
7. You win when your opponent has no stones left or cannot move.

## Board and setup

The 16-stone board is a 5×5 square with diagonals plus a triangle (gunungan) on each short side: 37 points, 20 straight lines. The 10-stone board is the same square without the triangles: 25 points, 16 lines. Points are named x,y, with x from 0 to 4 and y from 0 to 8.

![Starting positions on both boards](../images/starting-positions.png)

The board's middle column runs through both triangles. The triangle sides continue the square's inner diamond, so one capture rule works everywhere on the board.

## Full rules

These rules use the default options. Each rule that an option changes names that option in code style, such as `mustCapture`.

### Players and the start

- Two players. The server picks who moves first at random and shows it to both players before the first move. This replaces suit or hompimpa.
- Player A sits at the top of the board and player B at the bottom. Each player fills the points nearest them. The middle row starts empty.
- Players take turns. A turn is one move: a step, or a capture with any follow-on jumps.
- Each player has a bank of 5 minutes for the whole game. It runs only on their own turn. Each move adds 5 seconds to it, so quick moves save time for hard ones. A DAM claim adds nothing.
- A player who has not acted for 60 seconds of their turn is asked whether they are still there, and has 15 seconds to answer. Their clock keeps running.

### Moving

- A stone moves one step along a line to the next point, and that point must be empty.
- Stones move forward, sideways or diagonally forward, never backward. `backwardMove` set to true lets stones step backward too.
- Kings move by their own rule (see Kings).

### Capturing

- A capture uses three points in a row on one line: your stone, an opponent's stone next to it, and an empty point right behind that stone.
- Your stone jumps to the empty point, and the jumped stone leaves the board at once.
- A capture may go in any direction, backward included, even when `backwardMove` is false.
- Capturing is optional by default. `mustCapture` set to true makes it required: if any capture is possible, you must make one. You still choose which one.

### Multi-jumps (ngeracik)

- After a capture, if the same stone can capture again, it must keep jumping in the same turn (`mustContinueJump`, default true).
- When a stone has more than one way to keep jumping, the player picks the path.
- Only the stone that made the first capture can keep jumping. The turn ends when it has no capture left.
- With `mustContinueJump` set to false, a player may stop early. Stopping while a jump is still possible counts as a missed capture.

### DAM

- A player misses a capture when they could have captured at the start of their turn but made a plain step instead. Stopping a multi-jump early also counts, when that is allowed.
- After a missed capture, the next player may call DAM before they make their own move. They then remove exactly `damPenalty` of the other player's stones (0 to 3, default 3), any they choose. After that they still make their move.
- Only the next player can call DAM, and only before they move. Once they move, the chance is gone. The game lights up the DAM button for the next player whenever DAM can be called.
- If the player who missed has no more stones than `damPenalty`, DAM removes them all, and that player loses. The engine caps the count at the stones that player has left.
- DAM is off when `damPenalty` is 0 or `mustCapture` is true.

### Kings (raja)

- A stone becomes a king when its move ends on the promotion target (`promotionTarget`):
  - apex, the default for 16 stones: the far middle point of the opponent's triangle. Player A's target is point 2,8 and player B's is 2,0.
  - farRow, the default for 10 stones: any point on the opponent's back row.
- A stone that passes the target during a multi-jump and jumps on stays a normal stone.
- A king may move in any direction. With `king` set to oddSteps (the default), it slides an odd number of points (1, 3, 5 or 7) along one straight line, over empty points only. Only the board's middle column is long enough for 7.
- A king captures like a stone: only an opponent's stone right next to it, landing on the empty point right behind.
- `king` set to flying lets a king slide any number of empty points. `king` set to none means stones never promote.

### Winning

- You win when your opponent has no stones left, or has no legal move on their turn.
- A player whose clock runs out loses. So does a player who does not answer when asked whether they are still there. A player may also resign at any time, and the other player wins.

### Draws

- The game is a draw after 100 moves in a row with no capture (`drawAfterQuietMoves`). Each player's turn counts as one move, and a DAM removal counts as a capture.
- The game is a draw when the same position, with the same player to move, appears 3 times.
- While a DAM claim is pending, neither draw is declared. A claim resets the quiet-move count. If the player moves without claiming, the claim lapses and the draw checks apply again.
- A player may offer a draw. It is a draw if the other player accepts.

## Rule options

Players choose these before they queue or send an invite. The options are then locked, and both players see them before the first move.

| Option                | What it controls                                                        | Values                         | Default                    |
| --------------------- | ----------------------------------------------------------------------- | ------------------------------ | -------------------------- |
| `mode`                | Stones per player and the board                                         | 16 (37 points), 10 (25 points) | 16                         |
| `backwardMove`        | Normal stones may step backward                                         | true, false                    | false                      |
| `mustCapture`         | A capture is required when one is possible. Turns DAM off.              | true, false                    | false                      |
| `damPenalty`          | Stones the next player removes after a missed capture. 0 turns DAM off. | 0, 1, 2, 3                     | 3                          |
| `mustContinueJump`    | A stone keeps jumping while it can                                      | true, false                    | true                       |
| `king`                | How kings move                                                          | oddSteps, flying, none         | oddSteps                   |
| `promotionTarget`     | Where a stone becomes a king                                            | apex, farRow                   | apex for 16, farRow for 10 |
| `drawAfterQuietMoves` | Moves with no capture before a draw                                     | a whole number                 | 100                        |

Three repeats of the same position always end in a draw. It is not an option. The 10-stone board has no triangle, so `promotionTarget` is always farRow there.

## Presets

The queue only pairs players who chose the same settings, so the lobby offers three named presets. Each works with 16 or 10 stones. Names are Indonesian in both languages, with a line under each that is translated. Setup and `/rules` read the same names and lines, and `/rules` lists each preset's changes from the engine (`presetRules`).

| Preset       | Line under the name in Setup | Changes from the defaults          | For                                |
| ------------ | ---------------------------- | ---------------------------------- | ---------------------------------- |
| Klasik       | Classic rules, DAM is on     | None                               | Most players. This is the default. |
| Wajib makan  | You must capture. No DAM.    | `mustCapture` true, so no DAM      | Players who know checkers          |
| Raja terbang | Kings fly, stones step back  | `king` flying, `backwardMove` true | Faster, open games                 |

"Wajib makan" is the name punyasurya/dam-daman uses for its forced-capture mode. In an invite, players can also change single options. The match then shows as Custom.
