# Dam-daman motion and sound

Copied from the [Claude Doc](https://claude.ai/artifact/LiGVu3rbsqUAHbJTZeM1Ek) on 5 December 2026.

Every move is quick, short and physical, with no animation over 600 ms except the rare win celebration. Each event has one sound, taken from the sound list in [research.md](../research/build-research.md#sound).

## Principles

- **Respond on press.** A stone lifts and the select sound plays on pointer-down, not on release.
- **Movement uses `--ease-in-out`, entrances use `--ease-out`.** Never ease-in. The curves and durations are the motion tokens in `tokens.css`.
- **Short for frequent events.** A step or a capture happens dozens of times a match, so each stays under 300 ms. Only the win celebration and the king crown run longer, because they are rare.
- **Motion explains the rules.** The hop shows which stone was jumped. The pitch rising on each jump shows the chain growing. Nothing moves only for decoration during play.
- **One sound per event.** Sounds never stack: a capture plays the capture sound, not a slide and a land as well.
- **Sound follows the stone.** Each stone sound is panned left or right by the stone's position on the board, and its pitch varies by about 5% so repeats don't sound identical.
- **Opponent moves replay the same way,** so you see what they did. After a reconnect with more than 2 missed moves, the board jumps to the current position with no animation.

## Stone moves

A step takes 200 ms from tap to landing. A capture hop takes 260 ms. Distances are in board point spacing (s), so the timings work at any screen size.

| Event                     | What moves                                                                               | Duration and curve                                                 | Sound                         | Source                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------- | -------------------------------------------------------------------- |
| Lift (select)             | Stone rises 0.4 s and grows to 112%. Its shadow widens and the turn-yellow ring appears. | 140 ms, `--ease-out`                                               | Select                        | ZzFX click                                                           |
| Put down (deselect)       | Stone, shadow and ring return                                                            | 120 ms, `--ease-out`                                               | None                          |                                                                      |
| Slide one step            | Stone glides along the line to the next point                                            | 200 ms, `--ease-in-out`                                            | Slide at start                | ZzFX, quiet and short                                                |
| King slide, 3 to 7 points | Same glide, longer                                                                       | 200 ms plus 60 ms per extra point, at most 400 ms, `--ease-in-out` | Slide at start                | ZzFX                                                                 |
| Land                      | Stone settles: scale 104% to 100%, shadow snaps back                                     | 100 ms, `--ease-out`                                               | Land                          | ZzFX, one sound for every board theme. One set per theme comes later |
| Capture hop               | Stone arcs over the jumped stone, peak height 0.5 s at the halfway point                 | 260 ms, `--ease-in-out`                                            | Capture, at the halfway point | ZzFX impact and thud                                                 |
| Captured stone leaves     | Shrinks to 85% and fades out, starting at the halfway point of the hop                   | 180 ms, `--ease-out`                                               | Part of the capture sound     |                                                                      |
| Invalid tap               | Lifted stone shakes 4 px left and right, 3 times                                         | 240 ms, linear                                                     | Invalid move                  | ZzFX, soft and low                                                   |
| Jump path preview         | Yellow dashes flow toward the landing point                                              | 900 ms loop, linear                                                | None                          |                                                                      |

On Android, a capture also vibrates for 20 ms. iOS Safari has no vibration API, so it gets sound only.

## Multi-jump (ngeracik)

A turn with two jumps plays in about 700 ms after the player presses Play. Before that, the player plans the path by tapping each landing point.

While planning:

1. The player lifts a stone (140 ms, select sound).
2. Each tap on a legal landing point adds a numbered marker and extends the dashed yellow path. Each tap plays the select sound one semitone higher than the last.
3. The stones that will be captured dim to 40% and show an X.
4. Undo removes the last landing point and plays the select sound one semitone lower.

After Play:

1. Hop 1: 260 ms. The capture sound plays at its halfway point, at normal pitch.
2. Pause: 60 ms, so each jump reads as its own step.
3. Hop 2: 260 ms. The capture sound plays one semitone higher (`playbackRate` × 1.06). Each further jump goes up one more semitone.
4. Land: 100 ms, with the land sound.
5. If the stone ends on the promotion point, the king crown follows (see Game events).

The opponent sees the same hops and hears the same rising pitch, but not the planning.

## Game events

| Event                 | What moves                                                                                | Duration and curve               | Sound                                             | Source                     |
| --------------------- | ----------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------- | -------------------------- |
| Your turn starts      | Your player card gets its yellow outline. The timer ring appears full.                    | 200 ms, `--ease-out`             | Your turn                                         | ZzFX ding                  |
| Timer runs            | The ring empties smoothly                                                                 | 30 s, linear                     | None                                              |                            |
| Last 5 seconds        | The ring turns kite red. The number grows to 106% and back on each second.                | 120 ms per tick, `--ease-out`    | Timer warning, once per second                    | ZzFX tick                  |
| DAM becomes available | DAM button fades in from 95%                                                              | 250 ms, `--ease-out`             | None                                              |                            |
| DAM called            | Opponent stones become pickable. Each one you pick pops: 100% to 115% to gone.            | 220 ms per stone, `--ease-out`   | DAM on the call, a soft pop per stone             | ZzFX                       |
| Stone becomes king    | A crown drops onto the stone with a small bounce                                          | 560 ms, `--ease-spring`          | King                                              | ZzFX rising chime          |
| You win               | Stones and sparkles burst out, then the crown lands on your stone. Both float afterwards. | 520 ms burst, crown after 260 ms | Win                                               | ZzFX jingle, later ZzFXM   |
| You lose              | The result card fades in. No burst.                                                       | 250 ms, `--ease-out`             | Lose                                              | ZzFX jingle in a minor key |
| Draw                  | The result card fades in                                                                  | 250 ms, `--ease-out`             | Draw                                              | ZzFX short neutral jingle  |
| Invite arrives        | The invite card slides down from above the lobby list                                     | 300 ms, `--ease-out`             | Invite                                            | ZzFX                       |
| Button press          | Button sinks 4 px onto its bottom edge                                                    | 120 ms, `--ease-out`             | Primary buttons only: Play, Find a match, Rematch | ZzFX click                 |
| Board theme change    | Old board crossfades to the new one                                                       | 200 ms, `--ease-out`             | None                                              |                            |

The landing boards float on a 3.6 s and 4.4 s loop, out of step with each other. Nothing floats on the match screen while a game is running.

## Reduced motion and audio

### When reduce motion is on

Reduce motion means less movement, not none. Changes that explain the game stay, as fades.

- Slides and hops become a 120 ms crossfade: the stone fades out at its start point and in at its end point. The captured stone fades out at the same time.
- The lift shows the yellow ring and a stronger shadow, without rising or growing.
- The invalid-tap shake becomes a 200 ms red outline flash.
- The jump path stays dashed but does not flow.
- The win burst, crown drop, landing float and timer pulse are off. Their final picture shows at once.
- Sounds play as normal.

### Audio settings

- Settings has two sliders, Sound effects (default 80%) and Music (default 40%), and one Mute everything switch.
- All sounds are decoded once into `AudioBuffer`s when the audio unlocks.
- Mobile browsers need a tap before any sound can play. The first tap anywhere unlocks the audio context, and signing out closes it.
- Effects, music and mute are three gains on one graph. Music has its own volume and no music yet.
- When the tab is hidden, sounds stop. An invite then uses a browser notification instead of a sound, once notifications are built. Until then it is silent.
- The Kenney packs ("Impact Sounds", "UI Audio") are not used yet, so every sound is ZzFX. Credits for every downloaded file go in `CREDITS.md`. Use CC0 or CC BY sounds only.
- A DAM claim pops its stones 60 ms apart, so they stay separate sounds.
