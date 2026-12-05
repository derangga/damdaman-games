# Phase 0 handover: design for Dam-daman

The prompt used to start the Phase 0 (design) session. Phase 0 is complete; see [phase-0-decisions.md](../decisions/phase-0-decisions.md) for the results.

---

You are helping me design Dam-daman, an online version of the traditional Indonesian board game, before any code is written. This session covers Phase 0 only: design. Building starts in Phase 1, in another session.

## Read first

The full research and plan is in the Claude Doc "Dam-daman on Cloudflare: Build Research": https://claude.ai/artifact/LcHPLxERm1Jzr3DjMHvuBh

Read its Game rules, Board geometry, Roadmap, Design tools and Sound sections before you start. If anything below disagrees with that doc, the doc wins. Ask me if the difference matters.

## What is already decided

- Rules: the game follows the wikibooks page (Katalog Permainan Tradisional Jawa Barat/Dam-Daman). Where it says nothing, defaults come from open-source versions. Disputed rules are per-match options.
- Two modes:
  - 16 pieces each: a 37-point board, a 5×5 square with diagonals plus a triangle (gunungan) on each short side.
  - 10 pieces each: the same square without triangles, 25 points.
  - In both, each player fills the two rows nearest them, and the middle row starts empty.
- Rule options and defaults:
  - `backwardMove` false
  - `mustCapture` false
  - `damPenalty` 3: the next player may remove 3 of the opponent's pieces after a missed capture, before their own move
  - `mustContinueJump` true
  - `king` "oddSteps": a king slides 1, 3 or 5 points in a straight line and captures only a piece next to it
  - `promotionTarget` "apex" for 16 pieces (the far middle point of the opponent's triangle), "farRow" for 10 pieces
  - draw after 100 moves with no capture, or the same position 3 times
- Sign-in with Google or GitHub. Players either join a queue or invite a friend. The mode and rule options are locked before either.
- Each player picks their own look: four board themes (cement and chalk, carved teak, dry sand, retro terrazzo), a stone style, or random. One player's choice never changes the other player's screen.
- The board and stones are drawn by our own WebGL2 renderer, so mockups show the intended look; they are not final art.
- Sound: ZzFX (sounds from code) plus Kenney CC0 stone sounds. The sound list is in the doc.

## What Phase 0 must produce

Make each item in the Claude tool named here, one at a time, and show me each before moving on.

1. Rules sheet (Claude Doc): the full rules in plain English, the option list with defaults, and 2 or 3 named presets, for example "Wikibooks classic" and "Forced capture". Include a short "How to play" version for players.
2. User flow (Claude Whiteboard): sign in, lobby, invite or queue, match, result, history. Also a state diagram for a user's status (`idle`, `queued`, `invited`, `inviting`, `in_match`) and an invite's life (pending, accepted, declined, expired, cancelled).
3. Screens (Claude Design), mobile first, then desktop: landing, lobby, match setup, match, result, history, and settings (theme, stones, sound). Start with the match screen, because it carries the game: the board, both players, the turn clock, captured pieces, the DAM claim button, and the multi-jump path preview.
4. Visual direction (Claude Design): a mood board for the four board themes and the stone styles, plus design tokens (colors, type, spacing) that later go into `apps/web/tokens.css`.
5. Motion and sound notes (Claude Doc or a section of the rules sheet): timing for slide, lift, capture and multi-jump, and which sound plays on each.

## Gate to finish Phase 0

The match screen mockup works on a phone and on desktop, and I agree with the rules sheet.

## Open questions to settle with me

- Should `backwardMove` default to true? The wikibooks page says a piece moves "forward or in another direction".
- Is the "puncak" the far middle point of the triangle, or any point in its far row?
- Names for the rule presets.

## How to work

- Write in plain English: short sentences, no jargon, sentence-case headings.
- Do not refer to earlier drafts. Write everything as the final version.
- Keep it accessible. Never use color as the only signal, so the two players' pieces also differ in shape or pattern. Make touch targets at least 44 px, and keep text readable at phone size.
- Respect the game's Indonesian roots in names and visuals, without clichés.
- Ask me before decisions that are hard to change later.
