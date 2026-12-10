# Dam-daman

An online version of Dam-daman, the traditional Indonesian board game. Two players move stones along lines and capture by jumping. Players sign in with Google or GitHub, then join a queue or invite a friend.

The game runs fully on Cloudflare: one Worker, Durable Objects for matches and players, and D1 for accounts and history. The backend uses TypeScript with Effect, and Alchemy deploys it. The board is drawn by a hand-written renderer with WebGPU, WebGL2 and Canvas 2D backends.

## Docs

Start with [the docs index](docs/README.md), which lists every doc by folder.

| Folder                                 | What is in it                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| [docs/game](docs/game)                 | The rules sheet, and the motion and sound for each game event                              |
| [docs/architecture](docs/architecture) | System design, database design, tech stack and project structure, and the system reference |
| [docs/guides](docs/guides)             | How to run the whole game on your machine                                                  |
| [docs/decisions](docs/decisions)       | Decisions and the reasons for them                                                         |
