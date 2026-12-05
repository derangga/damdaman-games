import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// Under `alchemy dev`, Vite forwards these paths to the Worker. Same origin as in production.
const worker = "http://localhost:1337"

export default defineConfig({
	plugins: [react()],
	server: {
		proxy: {
			"/api": worker,
			"/auth": worker,
			"/ws": { target: worker, ws: true },
		},
	},
})
