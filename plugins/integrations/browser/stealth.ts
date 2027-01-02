// Sites such as Google refuse to sign in from a browser that looks automated ("This browser or app may not be
// secure"): Playwright's Chromium calls itself HeadlessChrome and sets navigator.webdriver while it drives the page.

/** Keeps Blink's AutomationControlled off: `navigator.webdriver` stays false while Playwright drives the page. */
export const NO_AUTOMATION_ARGS = ["--disable-blink-features=AutomationControlled"];

/** The version in Playwright's bundled Chromium; bump it when Playwright's Chromium is updated. */
export const CHROME_VERSION = "161.0.0.0";

/** A plain Chrome user agent for Playwright's bundled Chromium, as if it ran headed on this machine's OS. */
export function chromeUserAgent(version = CHROME_VERSION, platform: string = process.platform): string {
	let os = "X11; Linux x86_64";
	if (platform === "darwin") os = "Macintosh; Intel Mac OS X 10_15_7";
	else if (platform === "win32") os = "Windows NT 10.0; Win64; x64";
	return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
}

/** The browser's own user agent with the headless marker taken out (Chrome on another machine reports its version). */
export function plainUserAgent(userAgent: string): string {
	return userAgent.replace(/\bHeadlessChrome\//, "Chrome/");
}
