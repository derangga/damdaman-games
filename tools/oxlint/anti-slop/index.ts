import { eslintCompatPlugin } from "./plugins.ts"

import { noModuleMockingRule } from "./rules/no-module-mocking.ts"
import { noRuntimeTypeofRule } from "./rules/no-runtime-typeof.ts"
import { noForbiddenTermInSymbolNamesRule } from "./rules/no-shape-in-symbol-names.ts"
import { noUnknownParametersRule } from "./rules/no-unknown-parameters.ts"

/** The anti-slop rules that @cloudflare/oxlint-config does not ship. The rest run there as `quality/*`. */
const antiSlopPlugin = eslintCompatPlugin({
	meta: { name: "anti-slop" },
	rules: {
		"no-module-mocking": noModuleMockingRule,
		"no-runtime-typeof": noRuntimeTypeofRule,
		"no-shape-in-symbol-names": noForbiddenTermInSymbolNamesRule,
		"no-unknown-parameters": noUnknownParametersRule,
	},
})

export default antiSlopPlugin
