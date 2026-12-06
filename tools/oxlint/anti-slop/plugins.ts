// shortcut: stands in for the two runtime helpers of `@oxlint/plugins`, so the repo needs no extra package. Upstream they
// add an ESLint-style `create` beside `createOnce`; Oxlint runs `createOnce` rules as they are. Install `@oxlint/plugins`
// if these rules ever need to run under ESLint. The `import type` lines that still name it are erased before Oxlint runs them.
export const defineRule = <T>(rule: T): T => rule
export const eslintCompatPlugin = <T>(plugin: T): T => plugin
