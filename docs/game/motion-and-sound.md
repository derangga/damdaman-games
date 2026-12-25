# Dam-daman motion and sound

Copied from the [Claude Doc](https://claude.ai/artifact/LiGVu3rbsqUAHbJTZeM1Ek) on 5 December 2026.

Every move is quick, short and physical, with no animation over 600 ms except the rare win celebration and the opening scene of a match. Each event has one sound; the sounds are defined in `apps/web/src/audio/sounds.ts`.

## Principles

- **Respond on press.** A stone lifts and the select sound plays on pointer-down, not on release.
- **Movement uses `--ease-in-out`, entrances use `--ease-out`.** Never ease-in. The curves and durations are the motion tokens in `tokens.css`.
- **Short for frequent events.** A step or a capture happens dozens of times a match, so each stays under 300 ms. Only the win celebration, the king crown and the opening scene run longer, because they are rare: the scene plays once, when a match opens.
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

| Event                 | What moves                                                                                                    | Duration and curve                | Sound                                             | Source                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------- | -------------------------- |
| Your turn starts      | Your player card gets its yellow outline. The timer ring appears full.                                        | 200 ms, `--ease-out`              | Your turn                                         | ZzFX ding                  |
| Timer runs            | The ring empties as the bank runs, and shows the time left as `m:ss`                                          | 5 min, linear                     | None                                              |                            |
| Last 10 seconds       | The ring turns kite red. The number grows to 106% and back on each second.                                    | 120 ms per tick, `--ease-out`     | Timer warning, once per second                    | ZzFX tick                  |
| DAM becomes available | DAM button fades in from 95%                                                                                  | 250 ms, `--ease-out`              | None                                              |                            |
| DAM called            | Opponent stones become pickable. Each one you pick pops: 100% to 115% to gone.                                | 220 ms per stone, `--ease-out`    | DAM on the call, a soft pop per stone             | ZzFX                       |
| Stone becomes king    | A crown drops onto the stone with a small bounce                                                              | 560 ms, `--ease-spring`           | King                                              | ZzFX rising chime          |
| You win               | Stones and sparkles burst out, then the crown lands on your stone. Both float afterwards.                     | 520 ms burst, crown after 260 ms  | Win                                               | ZzFX jingle, later ZzFXM   |
| You lose              | The result card fades in. No burst.                                                                           | 250 ms, `--ease-out`              | Lose                                              | ZzFX jingle in a minor key |
| Draw                  | The result card fades in                                                                                      | 250 ms, `--ease-out`              | Draw                                              | ZzFX short neutral jingle  |
| Local game ends       | The result and Play again fade in where the buttons were. The board does not move.                            | 200 ms, `--ease-out`              | The jingle of the result                          |                            |
| A match opens         | The opening scene: both players, their titles, two stones that meet, VS. See [Opening scene](#opening-scene). | 3.5 s, 2.6 s against the computer | Capture, once, when the stones hit                | The capture sound, reused  |
| New title             | The card fades in and rises 8 px. Wear it fades it out, down 8 px, in 180 ms.                                 | At most 300 ms, `--ease-out`      | None of its own                                   |                            |
| Invite arrives        | The invite card slides down from above the lobby list                                                         | 300 ms, `--ease-out`              | Invite                                            | ZzFX                       |
| Button press          | Button sinks 4 px onto its bottom edge                                                                        | 120 ms, `--ease-out`              | Primary buttons only: Play, Find a match, Rematch | ZzFX click                 |
| Setup chip press      | The chip shrinks to 97%                                                                                       | 120 ms, `--ease-out`              | None                                              |                            |
| Board theme change    | Old board crossfades to the new one                                                                           | 200 ms, `--ease-out`              | None                                              |                            |
| Tutorial step         | The ring on the stone to move grows to 108% and back while the step waits. None with reduced motion.          | 1.2 s each way, `--ease-in-out`   | None                                              |                            |

### Opening scene

The scene plays over the match, once, when a match is found or a game against the computer starts. A reload, a reconnect, a rematch, Play again and Return to the match go straight to the board. The board loads under it, and it takes no taps and hears no "Your turn" sound until the scene is gone. The code is in `apps/web/src/app/Opening.tsx` and `opening.css`.

| Part    | What moves                                                                                                                              | Duration and curve                           |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Enter   | The two halves slide in, the opponent from above and you from below. On a wide screen they come from the sides. The players follow.     | 420 ms, `--ease-out`                         |
| Waiting | Only online, when a player is not connected yet. That side dims, with a turning ring, the text and the countdown. The other stone bobs. | As long as the match waits                   |
| Stones  | Two stones fly in from the edges, hit, and spring back to rest                                                                          | 620 ms, `--ease-in-out` then `--ease-spring` |
| VS      | VS grows from 60%, with a yellow ring that spreads                                                                                      | 300 ms spring, ring 600 ms `--ease-out`      |
| Titles  | Each title plate shrinks from 118% as it fades in. Then the line with who moves first and the rules fades in.                           | 300 ms and 200 ms, `--ease-out`              |
| Exit    | The stones, VS and the line fade, and the halves slide out                                                                              | 380 ms, `--ease-in-out`                      |

The stones meet only when both players are connected. If the match is cancelled, or another tab takes it, the scene goes at once. Online it lasts 3.5 s plus any wait, and the first turn gets those 3.5 s back on the clock. Against the computer it lasts 2.6 s, with no waiting and no title for the computer, and the computer moves first only after it.

With reduce motion, everything in the scene only fades, on the same timing, and the ring and the bobbing stone stay still.

### Title plates

A title plate moves for as long as it is on screen: each has its own small loops of 1.6 s to 36 s, such as a blinking tuyul or a turning wheel, and Rahwana Slayer has flames on a WebGL canvas. They are decoration, so they appear on the Titles screen, the friend profile, the new-title card and the opening scene, and never next to a board in play. In the opening scene each loop plays once. A few pieces that fall, such as the coin and the lock's shackle, speed up as they drop, which is the one place an ease-in curve is allowed. When the tuyul ducks, his fingers slip back over the plate's top edge and go behind it with him. The moves are in `apps/web/src/titles/plate-motion.ts`.

The loops and the flames stop while the plate is off screen. With reduce motion the plate is still, and the flames show one frame. Without WebGL there are no flames.

The landing boards float on a 3.6 s and 4.4 s loop, out of step with each other. Nothing floats on the match screen while a game is running.

The result headline and the score card rise 8 px as they fade in, for a win, a loss or a draw. The card starts 60 ms after the headline. A win's burst and crown play on top.

## Screen changes

Screen changes are in `apps/web/src/app/screen-motion.ts` and `navigation.css`. Between two screens that have the header and the tab bar, the bars stay still and only the new page animates in. The old page goes at once. These changes use no view transition, so the tab bar is never part of one while its indicator slides.

Into or out of the shell, the change uses the browser's view transitions. A browser without them changes the screen at once. Each screen's page is its own layer, so the old page fades out in 100 ms where the player left it, scrolled or not, and never morphs into the new one. The new page starts 40 ms later, when the old one is over 90% gone, so two pages of text never show through each other. The direction comes from how deep each screen sits: Landing is 0. Lobby, History and Settings are 1. Setup, and the three screens under Settings (Account, Board and stones, Sound and notifications), are 2. The match, Rules and Privacy are 3, so Rules and Privacy open deeper than every screen that links to them, and Back from them drops. The tutorial sits at 2. Like the match, it opens with no view transition, because its board canvas must not mount inside one.

The router puts the scroll back itself on Back and Forward (`history.scrollRestoration` is manual while the app runs). The browser would scroll the old screen before the transition captures it, so the old page would jump before it fades. A new screen starts at the top, and the scroll moves only after the old screen is captured. A reload keeps the browser's own restore.

| Change                                          | What moves                                                                                                            | Duration and curve                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Tab to tab (Play, History, Settings)            | The new page fades in. No movement, because players switch tabs often.                                                | 160 ms, `--ease-out`                              |
| Deeper, as Lobby to Setup or Settings to Rules  | The new page rises 8 px as it fades in                                                                                | 200 ms, 40 ms later out of the shell              |
| Shallower, as Setup to Lobby or Back from Rules | The new page drops 8 px from above as it fades in                                                                     | 200 ms, 40 ms later out of the shell              |
| The current tab changes                         | The tab's paper and navy label slide to the new tab as one clipped shape                                              | 200 ms, `--ease-in-out`                           |
| Into or out of the shell, as Landing            | The header and the tab bar fade with the page                                                                         | 100 ms out, 200 ms in                             |
| Arriving at the match                           | No view transition. The loading skeleton grows from 98% as it fades in, and the board takes over from it with a fade. | 280 ms, then 160 ms, `--ease-out`                 |
| Leaving the match or the result                 | The match fades out, and the next page drops in from above                                                            | 100 ms out, then 200 ms after 40 ms, `--ease-out` |
| Match menu or Resign confirm opens              | The sheet grows from 96% as it fades in, over a fading backdrop                                                       | 200 ms, `--ease-out`                              |
| Tab press                                       | The tab shrinks to 97%                                                                                                | 120 ms, `--ease-out`                              |

The match has no view transition because its board canvas goes to a render worker as it mounts. Inside a view transition the worker drew its first board about 400 ms late, so early taps on the board did nothing. A transition still playing when a match is found is skipped for the same reason. A swipe back on iOS already animates, so a Back that the browser animated gets no second transition. The page takes no taps while a transition plays.

## Reduced motion and audio

### When reduce motion is on

Reduce motion means less movement, not none. Changes that explain the game stay, as fades.

- Slides and hops become a 120 ms crossfade: the stone fades out at its start point and in at its end point. The captured stone fades out at the same time.
- The lift shows the yellow ring and a stronger shadow, without rising or growing.
- The invalid-tap shake becomes a 200 ms red outline flash.
- The jump path stays dashed but does not flow.
- The win burst, crown drop, landing float and timer pulse are off. Their final picture shows at once.
- Screen changes, the match skeleton, the menu sheet and the result keep their fades but do not rise, drop or grow. The current tab's paper moves to the new tab at once.
- Sounds play as normal.

### Menu sounds

Every screen except the sign-in page, the match and the tutorial (`apps/web/src/app/hushed.ts`) plays a sound on a click, from one listener in `apps/web/src/audio/ui-sounds.ts`. Mute and the Sound effects slider apply to them like any other sound.

| Click on                                           | Sound   | Feel                         |
| -------------------------------------------------- | ------- | ---------------------------- |
| A button or link                                   | Tap     | Short rising bloop           |
| A tab in the bar                                   | Nav     | Two-step hop up              |
| A Back link (Settings sub-screens, Rules, Privacy) | Back    | Two-step hop down            |
| A switch                                           | On, Off | Two notes up, two notes down |
| Play, Find a match, Rematch                        | Click   | Plays its own, no Tap on top |

A match found from the queue plays Found, a short rising fanfare, before the match opens. All of them are ZzFX, so there are no files and no licences.

### Lobby music

The same screens play a looping song, from `apps/web/src/audio/music.ts` and the score in `score.ts`. It is made in the browser with oscillators, so it has no file and no licence. It is 8 bars at 96 BPM (20 s) over Am, F, C, G twice. A bell melody on the pentatonic scale C D E G A, a pad, a bass line, a soft kick, a hat and a wood-block tick play together. On every second pass the bells double an octave up, so the loop does not repeat exactly.

The song fades in over about 1.5 s on the first tap, which is when the audio unlocks. It fades out when the player enters the sign-in page, a match or the tutorial, and fades back in on return, at the next bar. It pauses with the tab. The Music slider and Mute everything control it.

### Audio settings

- The Sound and notifications screen in Settings has two sliders, Sound effects (default 80%) and Music (default 40%), and one Mute everything switch.
- All sounds are decoded once into `AudioBuffer`s when the audio unlocks.
- Mobile browsers need a tap before any sound can play. The first tap anywhere unlocks the audio context, and signing out closes it.
- Effects, music and mute are three gains on one graph. Music has its own volume and plays the lobby song.
- When the tab is hidden, sounds stop. An invite then uses a browser notification instead of a sound, once notifications are built. Until then it is silent.
- The Kenney packs ("Impact Sounds", "UI Audio") are not used yet, so every sound is ZzFX. Credits for every downloaded file go in `CREDITS.md`. Use CC0 or CC BY sounds only.
- A DAM claim pops its stones 60 ms apart, so they stay separate sounds.
