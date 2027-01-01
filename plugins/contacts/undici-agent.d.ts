// Import only the dispatcher. Undici's top-level fetch wrapper uses __filename,
// which isn't available in a Pi plugin. Node already supplies fetch.
declare module "undici/lib/dispatcher/agent.js" {
	export { Agent as default } from "undici";
}
