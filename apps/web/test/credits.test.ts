import { expect, test } from "bun:test"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dir, "../../..")
const sounds = join(root, "apps/web/public/sounds")

test("CREDITS.md names every file in public/sounds, and ZzFX", () => {
	const credits = readFileSync(join(root, "CREDITS.md"), "utf8")
	const files = existsSync(sounds)
		? readdirSync(sounds).filter((name) => !name.startsWith("."))
		: []
	for (const file of files) {
		expect(credits).toContain(file)
	}
	expect(credits).toContain("ZzFX")
	expect(credits).toContain("Frank Force")
})
