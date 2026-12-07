# Code conventions: Dam-daman

These conventions cover what the linters cannot check. oxlint, oxfmt and the ast-grep rules handle formatting and the rest, so this guide leaves those to them.

## Branches

oxlint allows one level of ternary and requires braces on every `if`. When a value depends on two or more conditions, write a small named function with one `if (…) { return … }` per case. In JSX, move the branch into a small component that does the same.

## Effect code in `apps/worker`

- Write each handler as an `Effect.gen` body for the happy path, followed by one `.pipe()` that handles every error the body can raise. With `Effect.fn`, handle them in the function passed after the generator. [Tests swap the services, not the graph](../architecture/system-design.md#tests-swap-the-services-not-the-graph) shows the shape.
- Make each error a tagged value with the context a caller needs. [Errors](../architecture/system-reference.md#errors) lists them.
- Decide retry, escape or die for each error by [the error policy](../architecture/system-design.md#error-policy).
- Reach every outside resource through a service, so `bun test` can swap in the in-memory version. [Services](../architecture/system-reference.md#services) lists them.

## Data at the edges

- Decode outside data with `Schema` where it enters the system: socket messages, provider responses, D1 rows and stored JSON. [Trust boundaries](../architecture/system-reference.md#trust-boundaries) lists each edge and what happens when decoding fails.
- Use the branded ID types from `packages/protocol` for every ID.

## Durable Objects

- Before one object calls another, save the in-between state. [The rule for calls between objects](../architecture/system-design.md#write-the-in-between-state-before-you-call-another-object) explains why.
- Make every call between objects safe to receive twice. [Calls between objects](../architecture/system-reference.md#calls-between-objects) lists each one.

## The engine

`packages/engine` holds plain functions over plain data, with no Effect and no I/O. It returns rule errors as `Result` values. [Use Effect for the backend and keep the engine plain](../architecture/tech-stack.md#use-effect-for-the-backend-and-keep-the-engine-plain) explains why.

## Package boundaries

The packages import each other in one direction only. [Project structure](../architecture/tech-stack.md#project-structure) shows the allowed directions.
