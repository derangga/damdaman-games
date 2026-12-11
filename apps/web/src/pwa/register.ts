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
