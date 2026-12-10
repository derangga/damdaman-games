# Dam-daman docs

The docs are grouped by what you want to do. Each folder holds one kind of doc. The code is the source of truth: a doc can lag behind it, so check the code before you trust a doc.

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

| Doc                                                 | Read it to                                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [Engine and proofs](decisions/engine-and-proofs.md) | See why the engine is TypeScript with a Bend 2 model next to it, and the spike's timings                             |
| [Account deletion](decisions/account-deletion.md)   | See how a player deletes their account, what it removes, and what it does not reach                                  |
| [Turn clock](decisions/turn-clock.md)               | See why each player has a 5-minute bank with 5 seconds a move, and how the still-there check finds a player who left |

## Images

[images](images) holds the pictures the docs use.

## Where a new doc goes

| Kind of doc                                    | Folder                       |
| ---------------------------------------------- | ---------------------------- |
| A rule, or how the game looks, moves or sounds | `game/`                      |
| How the system is built                        | `architecture/`              |
| Steps to do a task, such as deploy or debug    | `guides/`                    |
| A decision and its reasons                     | `decisions/`, named by topic |
