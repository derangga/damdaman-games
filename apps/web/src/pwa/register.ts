/** Registers `/sw.js`. The caller runs it in production builds only, so `vite dev` and HMR never meet a Service Worker. */
export const registerServiceWorker = () => {
	if (!("serviceWorker" in navigator)) {
		return
	}
	// After `load`, so caching the shell never competes with the first paint.
	window.addEventListener("load", () => {
		// The app works without the worker, so a failed registration is not worth a message.
		navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined)
	})
}
