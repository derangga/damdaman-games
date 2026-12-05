import * as Cloudflare from "@alchemy.run/cloudflare"

// The path is relative to the repo root, where `alchemy dev` runs.
export const Database = Cloudflare.D1.Database("DB", { migrations: "./apps/worker/migrations" })
