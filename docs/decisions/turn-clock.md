# Turn clock: a 5-minute bank with 5 seconds a move, and a still-there check

Decided in issue #87.

## Choice

Each player has a bank of 5 minutes for the whole match. It runs only on their own turn. Each move adds 5 seconds, so a quick move can grow the bank past 5 minutes. Chess sites write this as "5+5". A player whose bank runs out loses by timeout.

A player who has not acted for 60 seconds of their turn is asked whether they are still there. They have 15 seconds to tap "I'm still here". The bank keeps running the whole time. No answer loses the match with the reason `abandoned`.

| Question                        | Answer                                                                                                                                                                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which clock                     | A bank and an increment, 5+5. The values are `CLOCK` in `packages/protocol/src/setup.ts`. The Worker reads `BANK_SECONDS`, `INCREMENT_SECONDS`, `AFK_CHECK_SECONDS` and `AFK_ANSWER_SECONDS` over them.                                   |
| A choice in Setup               | None. Every match, queued or invited, has the same clock, so the six queues stay six.                                                                                                                                                     |
| The first turn                  | 3.5 s more (`OPENING_MS`), for the opening scene that covers the board. The still-there check waits the same. Unused seconds never reach the bank. A rematch gets them too, because the Room does not know it is a rematch.               |
| A player who walks away         | The still-there check after 60 s of the turn, with 15 s to answer. The other player waits at most about 75 s, not the whole bank.                                                                                                         |
| Disconnects                     | The bank keeps running while a player is away. The reconnect deadline (60 s) or the bank ends the match, whichever comes first. The check is skipped while the player to move has no open socket.                                         |
| A DAM claim                     | No increment, and the bank keeps running. The claim and the move after it are one turn, and only the move adds 5 s. A claim does restart the 60 s before the check.                                                                       |
| Local play and the computer     | No clock. Nobody waits on the other side, so there is nothing to lose on time.                                                                                                                                                            |
| Rooms playing during the deploy | The new `clock` table starts empty, which is a full bank. The player to move keeps the old 30-second deadline for that turn, then gets a full bank, so neither seat plays on with what was left of a 30 s turn. `schema_version` stays 1. |

## Why a bank

Players said the 30-second turn rushed them. A fixed limit for each turn gives an obvious step and a multi-jump with a DAM the same time. With a bank a player can spend 2 minutes on one hard position and win the time back on easy moves.

The other clocks the issue compared:

- A longer turn (45 or 60 s) changes only config and copy, but the hard positions still have a cap.
- A bank with a Bronstein delay gives back only the time a move used, up to the delay, so the bank never grows. It is harder to explain on a card.
- Byo-yomi, a fixed limit for each move once the bank is empty, adds a second phase to show and to test.

Lichess estimates a game's length as the starting time plus 40 times the increment. For 5+5 that is 300 + 200 = 500 s, about 8 to 9 minutes for each player. The issue asked to check this against `matches.turns` in production D1. That check was not run before this decision. If the median match is well above 80 turns, raise the bank.

## Why the still-there check

With a 5-minute bank, an absent player would make the other wait up to 5 minutes. The check finds them in about 75 seconds.

The check is timed from the start of the turn, not from the last tap or mouse move. A player who is thinking makes no input, especially on a phone, so input cannot tell a thinker from someone who left. A thinker pays one tap for each minute on a hard position.

The Room owns the check, so a closed laptop with an open socket is caught too. A changed client could answer the check without a person. It gains nothing: the bank still ends the turn, which is the wait the game had before the check.

`abandoned` is its own win reason, so history can tell a player who left from one who ran out of time. D1's `matches.reason` column is free text, so the new value needed no migration.

Two options were rejected. A 30-second limit on each player's first move finds a player who never arrived, but not one who leaves later. A button that lets the waiting player claim the win puts the work on the player who did nothing wrong.

## Messages

- `game:afk { seq, seat, deadline }` from the Room. It bumps `seq` like `game:presence`. `deadline` is null once the check is answered.
- `game:present {}` from the player to move. It has no `seq`, so a tap that crosses a move is never rejected as stale.
- `MatchView` gains `banks` (what each seat has left at `serverNow`) and `afkDeadline`. `game:turn_played` gains `bank`, the mover's time after the increment.
