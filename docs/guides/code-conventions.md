# Code conventions: Dam-daman

These conventions cover what the linters cannot check. oxlint, oxfmt and the ast-grep rules handle formatting and the rest, so this guide leaves those to them.

## Branches

oxlint allows one level of ternary and requires braces on every `if`. When a value depends on two or more conditions, write a small named function with one `if (…) { return … }` per case. In JSX, branch with `<Show>` or `<Switch>` and `<Match>`, because a component never returns early (see below).

## Solid components in `apps/web`

`apps/web` is Solid 2. A component function runs once, when it mounts, and only the reads inside JSX, memos and effects run again. Four ast-grep rules check the patterns that break this. Each has a test in `rule-tests/`.

- `no-react-imports`: import from `solid-js`, `@solidjs/web` and `@effect/atom-solid`, never from `react`, `react-dom` or `@effect/atom-react`.
- `no-props-destructuring`: read `props.name` where the value is used. A destructured prop keeps its first value. Use `props.size ?? 18` for a default and `omit(props, "a")` for the rest.
- `no-early-return-in-component`: the component's last statement is its only `return`. Put the branch in the JSX with `<Show>` or `<Switch>`, because an early return would never be undone.
- `atom-thunk`: atom hooks take a thunk and return an accessor, `useAtomValue(() => routeAtom)()`.

These the rules cannot check:

- A value derived from props or signals is a function or a `createMemo`, read in JSX. A `const` at the top of the body keeps its first value.
- A setter's value shows after the next microtask or `flush()`. Do not set a signal and read it back in the same handler.
- Write signals and atoms in event handlers, in `onSettled`, or in the second function of `createEffect(compute, apply)`. Never write them in a component body, a memo or an effect's compute.
- Mount-only work, such as focusing, measuring or handing the canvas to the render worker, goes in `onSettled`, because a `ref` runs before the element is in the page. Return the cleanup from the callback.
- Text inputs use `onInput`. Solid's `onChange` is the browser's change event, which fires when the field loses focus.
- Type children and element values as `Element` from `solid-js`. oxlint's type-aware rules cannot resolve `JSX.Element`.
- Navigation never runs inside a Solid `action`, because `flush` throws there and every screen change calls it.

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
