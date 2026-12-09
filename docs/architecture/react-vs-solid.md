# React 19 and Solid 2 in Dam-daman: a comparison

Moving the web app from React 19 to Solid 2 made the main JavaScript file 38.9 kB smaller after compression. That is 17% less for every player to download. Almost all of the saving comes from the framework itself. Pages also draw sooner, and the first screen shows about 0.2 seconds sooner on a slow network. All tests pass on both versions.

We measured both versions on 9 December 2026:

- React 19: commit `1205498` on `master`
- Solid 2: branch `solid-2` (issue #97)

Both used the same command, `bun run build:web`.

## What players download

The main file is `main-*.js`. Compressed (gzip) size is what travels over the network.

| File             | React 19  | Solid 2   | Change                  |
| ---------------- | --------- | --------- | ----------------------- |
| JavaScript       | 713.40 kB | 573.34 kB | 140.06 kB less (−19.6%) |
| JavaScript, gzip | 229.10 kB | 190.23 kB | 38.87 kB less (−17.0%)  |
| CSS, gzip        | 12.45 kB  | 12.45 kB  | no change               |
| Build time       | 1.14 s    | 1.12 s    | no change               |

The CSS file is exactly the same in both builds. This shows the move kept every class name that the styles depend on.

## The framework on its own

To compare the frameworks fairly, we built each one alone, with only the parts the app uses, then minified and compressed it.

| Framework                          | Minified  | Gzip     |
| ---------------------------------- | --------- | -------- |
| React 19.3.1 and React DOM 19.3.1  | 212.31 kB | 65.74 kB |
| Solid 2.0.5 and @solidjs/web 2.0.5 | 62.90 kB  | 23.80 kB |

Solid is 41.9 kB smaller after compression, about two thirds less than React.

The whole app saved 38.9 kB, which is a little less than 41.9 kB. The difference is the app's own code, which grew by about 3 kB. The section below explains why.

## What is inside the main file

This table shows how much of the main file each part takes. The sizes are before minification, so compare the shares rather than the sizes.

| Part                            | React 19 | Share | Solid 2  | Share |
| ------------------------------- | -------- | ----- | -------- | ----- |
| Framework                       | 568.0 kB | 34.7% | 117.1 kB | 9.4%  |
| Effect                          | 544.7 kB | 33.3% | 549.3 kB | 44.3% |
| App code (`apps/web/src`)       | 266.5 kB | 16.3% | 316.2 kB | 25.5% |
| Translated messages (Paraglide) | 165.3 kB | 10.1% | 165.3 kB | 13.3% |
| Board renderer                  | 72.1 kB  | 4.4%  | 72.1 kB  | 5.8%  |
| Protocol and rules engine       | 21.5 kB  | 1.3%  | 21.4 kB  | 1.7%  |

The framework row adds up these packages:

- React: `react-dom` 536.7 kB, `react` 17.3 kB, `scheduler` 9.3 kB, `@effect/atom-react` 4.6 kB.
- Solid: `@solidjs/signals` 79.9 kB, `@solidjs/web` 30.5 kB, `solid-js` 4.0 kB, `@effect/atom-solid` 2.7 kB.

Two things stand out.

First, Effect is now the largest part of the file, at 44%. Splitting it into a separate file is the next big saving. Issue #97 left that for a separate issue.

Second, the app's own code grew by 19%. Solid turns each component into code that builds and updates the page directly. React's components were short calls that handed this work to the framework. So some work moved from the framework into the app, and the total still went down.

## How the code changed

The app has 49 component files in both versions. They grew from 6,154 to 6,358 lines, which is 3.3% more.

| What the code does             | React                          | Uses | Solid                              | Uses |
| ------------------------------ | ------------------------------ | ---- | ---------------------------------- | ---- |
| Keep local state               | `useState`                     | 44   | `createSignal`                     | 35   |
| Run side effects               | `useEffect`, `useLayoutEffect` | 59   | `createEffect`, `onSettled`        | 58   |
| Work out a value from others   | `useMemo`                      | 3    | `createMemo`                       | 53   |
| Keep a function the same       | `useCallback`                  | 12   | a plain function                   | 0    |
| List what an effect depends on | dependency arrays              | 53   | not needed, Solid tracks it        | 0    |
| Show a list                    | `.map()`                       | 40   | `<For>`                            | 43   |
| Force a fresh component        | `key=`                         | 51   | keyed `<For>` or `<Show keyed>`    | 0    |
| Show something only sometimes  | `&&` and early returns         | 67   | `<Show>`, `<Switch>` and `<Match>` | 133  |
| Update the page right away     | `flushSync`                    | 2    | `flush`                            | 2    |
| Read and write atoms           | atom hooks                     | 42   | the same hooks, given a function   | 42   |

The biggest change is in worked-out values: `useMemo` was used 3 times, and `createMemo` is used 53 times.

In React, a component runs again from the top on every change, so it recalculates these values each time. In Solid, a component runs only once. An effect runs again whenever something it reads sends a change, even when the value is the same. A memo sits in between and passes on only real changes. That is why the Solid code needs many more of them.

In return, the 53 dependency arrays and 12 `useCallback` wrappers are gone.

## Tests

| Check                         | React 19           | Solid 2                               |
| ----------------------------- | ------------------ | ------------------------------------- |
| Unit tests (`bun run test`)   | 1,452 pass, 0 fail | 1,452 pass, 0 fail                    |
| End-to-end tests (Playwright) | not run again      | 47 pass, 0 fail                       |
| Type check, lint and format   | pass               | pass, with 4 new lint rules for Solid |

## Render speed

Solid draws every page sooner and does 12 to 16% less script work. On a slow network, players see the first screen about 0.2 seconds sooner. There is one cost: the first load blocks input a little longer.

We loaded each page 15 times per build in a phone-sized Chrome, with the processor slowed four times to act like a mid-range phone. The two builds took turns, so any slowdown on the test machine hit both equally. Each number is the middle value of the runs. The last column counts the runs where Solid was faster.

### First load

| Page              | Measure               | React  | Solid  | Change | Solid faster |
| ----------------- | --------------------- | ------ | ------ | ------ | ------------ |
| Landing           | First paint           | 172 ms | 164 ms | −4.7%  | 14 of 15     |
| Landing           | Script time           | 124 ms | 106 ms | −14%   | 14 of 15     |
| Rules             | First paint           | 180 ms | 164 ms | −8.9%  | 14 of 15     |
| Rules             | Script time           | 116 ms | 102 ms | −12%   | 14 of 15     |
| Match vs computer | Board drawn and ready | 242 ms | 209 ms | −14%   | 14 of 15     |
| Match vs computer | Script time           | 158 ms | 133 ms | −16%   | 14 of 15     |
| Match vs computer | Memory used           | 6.0 MB | 5.0 MB | −17%   | 14 of 15     |
| Tutorial          | Largest paint         | 212 ms | 168 ms | −21%   | 15 of 15     |
| Tutorial          | Script time           | 143 ms | 122 ms | −15%   | 14 of 15     |

All the main-thread work together, including layout and style, fell by 5 to 11% on every page.

### First load on a slow network

This test adds a slow 4G connection: 1.6 Mbps down, with 150 ms of delay. We ran it 8 times per build.

| Page              | Measure               | React    | Solid    | Change        | Solid faster |
| ----------------- | --------------------- | -------- | -------- | ------------- | ------------ |
| Landing           | First paint           | 1,624 ms | 1,432 ms | 192 ms (−12%) | 8 of 8       |
| Match vs computer | Board drawn and ready | 1,930 ms | 1,699 ms | 231 ms (−12%) | 8 of 8       |

This is where the smaller download helps most.

### Moving between screens

We clicked from Landing to Rules and back, through the app's own links and screen animations.

| Measure                    | React   | Solid   | Solid faster |
| -------------------------- | ------- | ------- | ------------ |
| Landing to Rules           | 45.5 ms | 50.6 ms | 4 of 15      |
| Rules back to Landing      | 48.2 ms | 46.4 ms | 11 of 15     |
| Script time for both moves | 28.0 ms | 31.6 ms | 2 of 15      |

Both are about the same. React is a few milliseconds faster going to Rules. The difference is small next to the screen animation that the browser plays anyway.

### Where Solid is slower

1. The first load blocks input longer. A long task is anything that holds the page for over 50 ms. Time past 50 ms is blocking time, when a tap has to wait. Solid's blocking time is 13 to 34 ms higher on every page: on Landing it went from 43 ms to 58 ms, and on the match from 43 ms to 77 ms. Each build has one long task, the first one. React's lasts about 90 ms and only runs the JavaScript, then React draws the screen in a separate task. Solid runs the JavaScript and draws the whole screen in one task of 105 to 125 ms. A possible fix is to start Solid's `render()` in the next task. We have not tried it yet, and it may delay the first paint by one frame.
2. The tutorial's first paint is 12 ms later, 156 ms against 168 ms. Its largest paint is 44 ms earlier, though, and that is when the board shows.
3. The match's largest paint varies too much to judge. The middle value went from 480 ms to 636 ms, but Solid was faster in 8 of 15 runs. It depends on when the render worker draws the board, so we do not read it as a real difference.

### What these tests leave out

- They ran in Chrome on a Mac with a slowed processor, not on a real phone. Issue #97 still asks for a Chrome Performance recording on a real device.
- The lobby, friends and history screens need a signed-in player and the server, so they are not here.
- The match test stops when the board is ready. It does not measure moves. A match against the computer has no running clock, so nothing updates while you wait.

We expect Solid to do less work during a timed online match. The clock changes four times a second, and in Solid only the text that shows the time should update. In React, the whole component around it ran again. Treat this as an expectation until a recording confirms it.

## Lessons from the move

The render tests did not catch these problems. Code review or a real browser found them.

1. Yes-or-no `data-` attributes render differently. React wrote `data-warning="true"` and `data-warning="false"`. Solid writes an empty attribute for true and removes it for false. So CSS like `[data-warning="true"]` stopped matching. The fix was to pass the words `"true"` and `"false"`.
2. Effects do not check whether a value really changed. The friends list read one number from the lobby state. It refetched the whole list on every lobby update, not only when that number changed. A memo in between fixed it.
3. Lists decide differently when to rebuild a row. `<For>` matches rows by object. The friends lists get new objects on every poll, so every row was rebuilt every 20 seconds and lost keyboard focus. Matching rows by `userId` fixed it.
4. `onChange` means something else. In Solid, it is the browser's own change event, which fires when you leave the field. Text fields and sliders need `onInput` to update as you type or drag.
5. An element is not on the page yet when its `ref` runs. Focusing a field, measuring it, and handing the board canvas to the render worker all moved into `onSettled`, which runs after the element is on the page.

## How we measured

- Bundle sizes come from Vite's build output for each commit.
- The share of each part comes from Rollup's size for each module inside `main-*.js`, before minification.
- Framework sizes come from a small file that imports only the framework functions the app uses, built with `bun build --minify` for the browser in production mode, then compressed with `gzip -9`.
- Code counts come from searching `apps/web/src` for each function name in both versions.
- Render speed comes from Playwright's headless Chrome. It loaded each production build from a local server that compresses files the way the Worker does, with no backend. Paint times come from the browser's own paint records. Script, layout and style time and memory come from Chrome's performance counters. "Ready" is the moment the screen's own content is on the page, and for a board, the moment the loading placeholder goes away.
