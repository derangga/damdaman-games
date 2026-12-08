# Dam-daman docs

The docs are grouped by what you want to do. Each folder holds one kind of doc.

## Play and feel

| Doc                                          | Read it to                                                          |
| -------------------------------------------- | ------------------------------------------------------------------- |
| [Rules sheet](game/rules.md)                 | Learn the rules, the rule options and the three presets             |
| [Motion and sound](game/motion-and-sound.md) | Find the timing of each animation and the sound for each game event |

## Build

Read these in order the first time.

| Doc                                                            | Read it to                                                                      |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [System design](architecture/system-design.md)                 | Understand the parts, the state machines, the flows and the error policy        |
| [Database design](architecture/database-design.md)             | See every table in D1 and in the Durable Objects, and the queries that use them |
| [Tech stack and project structure](architecture/tech-stack.md) | See which tool, package and folder each part uses, and why                      |
| [System reference](architecture/system-reference.md)           | Look up types, messages, timers and services                                    |

## Run and write code

| Doc                                              | Read it to                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| [Local development](guides/local-development.md) | Run the whole game on your machine and play two players locally         |
| [Production setup](guides/production-setup.md)   | Set up the OAuth apps and the Cloudflare token, then deploy production  |
| [Code conventions](guides/code-conventions.md)   | Write Effect, Durable Object and engine code the way the design expects |

## Decisions and background

| Doc                                                   | Read it to                                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Phase 0 decisions](decisions/phase-0-decisions.md)   | See what was agreed in the design phase: rules, flow, look, motion and sound                                             |
| [Engine and proofs](decisions/engine-and-proofs.md)   | See why the engine is TypeScript with a Bend 2 model next to it, and the spike's timings                                 |
| [Account deletion](decisions/account-deletion.md)     | See how a player deletes their account, what it removes, and what it does not reach                                      |
| [Turn clock](decisions/turn-clock.md)                 | See why each player has a 5-minute bank with 5 seconds a move, and how the still-there check finds a player who left     |
| [Build research](research/build-research.md)          | Read the research the plan started from: rules sources, board geometry, Cloudflare, Effect, rendering, roadmap and risks |
| [Phase 0 design handover](handover/phase-0-design.md) | See the prompt that started the Phase 0 design session                                                                   |
| [Phase 1 build handover](handover/phase-1-build.md)   | Start the Phase 1 build session in Claude Code                                                                           |

## Design files

| Folder                                             | Contents                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [design/screens](design/screens)                   | Landing, lobby, match setup, match, result, history and settings, for phone and desktop        |
| [design/visual-direction](design/visual-direction) | The six board themes, the stone styles and the design tokens                                   |
| [images](images)                                   | Pictures used by the docs: the board, the starting positions, the architecture and the roadmap |

The `.dc.html` files need the Claude Design viewer. The live versions are linked from [the project README](../README.md#design-files).

## Where a new doc goes

| Kind of doc                                    | Folder                                                 |
| ---------------------------------------------- | ------------------------------------------------------ |
| A rule, or how the game looks, moves or sounds | `game/`                                                |
| How the system is built                        | `architecture/`                                        |
| Steps to do a task, such as deploy or debug    | `guides/`                                              |
| What a phase agreed                            | `decisions/`, named `phase-N-decisions.md` or by topic |
| A prompt that starts a session                 | `handover/`                                            |
