# Dam-daman

An online version of Dam-daman, the traditional Indonesian board game. Two players move stones along lines and capture by jumping. Players sign in with Google or GitHub, then join a queue or invite a friend.

The game runs fully on Cloudflare: one Worker, Durable Objects for matches and players, and D1 for accounts and history. The backend uses TypeScript with Effect, and Alchemy deploys it. The board is drawn by a hand-written WebGL2 renderer, with a WebGPU renderer to follow.

## Status

Phase 0 (design) is complete, and the system design is written. Phase 1 (the rules engine and a two-player board on one screen) is next.

## Docs

Start with [the docs index](docs/README.md), which lists every doc by folder.

| Folder                                 | What is in it                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| [docs/game](docs/game)                 | The rules sheet, and the motion and sound for each game event                              |
| [docs/architecture](docs/architecture) | System design, database design, tech stack and project structure, and the system reference |
| [docs/guides](docs/guides)             | How to run the whole game on your machine                                                  |
| [docs/decisions](docs/decisions)       | Decisions agreed at the end of each phase                                                  |
| [docs/research](docs/research)         | The build research that the plan started from                                              |
| [docs/handover](docs/handover)         | Prompts that started each design session                                                   |
| [docs/design](docs/design)             | Design source files from Claude Design                                                     |

## Design files

The design source files from Claude Design are in [docs/design](docs/design):

- `screens/`: landing, lobby, match setup, match, result, history and settings, each for phone and desktop.
- `visual-direction/`: the six board themes, stone styles and design tokens.

These `.dc.html` files need the Claude Design viewer to render. Open the live versions here:

- [Screens](https://claude.ai/artifact/9BjJXvm4D8jS23t5WenzgY)
- [Visual direction](https://claude.ai/artifact/DjRZvbGnpEZLTZtDDcfnLJ)
- [User flow and states](https://claude.ai/artifact/TScqDeT99xB2Za2C3cEZKx) (Claude Whiteboard, not copied here)

## Roadmap

![Roadmap: nine phases, each with a gate](docs/images/roadmap.png)

| Phase                          | What gets built                                                 | Done when                                        |
| ------------------------------ | --------------------------------------------------------------- | ------------------------------------------------ |
| 0, design                      | Rules sheet, user flow, screens, themes, motion and sound notes | Match screen mockup and rules agreed (complete)  |
| 1, engine and one-screen play  | Rules engine, tests, Canvas 2D board                            | A full game plays to the end, and the tests pass |
| 2, one online room             | Alchemy stack, Room Durable Object, reconnect                   | Two browsers finish a match on a deployed stage  |
| 3, accounts                    | Hand-written OAuth, sessions in D1                              | Google and GitHub sign-in work                   |
| 4, invites and queue           | User Durable Objects, invites, Matchmaker                       | Invites and the queue both start matches         |
| 5, clocks and history          | Turn deadlines, forfeits, match history                         | Timeouts and disconnects end matches correctly   |
| 6, WebGL2 board and audio      | Own renderer, themes, instanced stones, Web Audio               | Smooth on a mid-range Android phone              |
| 7, WebGPU and worker rendering | Second renderer, OffscreenCanvas, fallback                      | The same picture on both renderers               |
| 8, launch                      | PWA, notifications, rate limits, paid plan                      | A public beta link you can share                 |
