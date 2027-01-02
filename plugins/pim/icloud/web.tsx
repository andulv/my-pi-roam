import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type ThingViewProps, thingPage, useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import s from "./cloud.module.css";
import { Account, Browser, messages, type Request } from "./contract.ts";
import type { Ask, Query, Result } from "./items.ts";
import { Library } from "./library.tsx";

import type { Extra } from "./services.tsx";

function CloudIcon() {
	return (
		<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
			<path fill="#299bff" d="M6 19a5 5 0 0 1-.6-10A7 7 0 0 1 19 10a4.5 4.5 0 0 1 0 9Z" />
		</svg>
	);
}
export default defineFacet((_host, self) => {
	thingPage(self, Account, {
		title: messages.message("title"),
		icon: CloudIcon,
		views: [{ id: Browser, title: messages.message("title"), area: "main", component: Page, read: ["ready"] }],
	});
	self.contribute(Translations, messages.translations);
});
type Props = ThingViewProps<typeof Account, ["ready"]>;
function Page({ held, thing, workspace }: Props) {
	return <Client workspace={workspace} key={thing} held={held} />;
}
function Client({ held, workspace }: Pick<Props, "held" | "workspace">) {
	const access = held.can.access;
	const services = held.can.services;
	const { overlap } = useAction(held);
	const [state, change] = useState("loading"),
		[error, fail] = useState(""),
		[busy, wait] = useState(false);
	const ask = useCallback<Ask>(
		async (q: Query) => {
			if (!access) return { error: "iCloud access required." };
			try {
				const r = await overlap((ctx) =>
					q.op === "link"
						? access.link({ keys: q.keys, variant: q.variant || "original" }, ctx)
						: access.query(q, ctx),
				);
				if (r.kind === "done") return q.op === "link" ? { url: r.value } : (JSON.parse(r.value) as Result);
			} catch {}
			return { error: "Request failed. Reopen iCloud to retry." };
		},
		[access, overlap],
	);
	const extra = useCallback<Extra>(
		async (q) => {
			if (!services) throw new Error();
			const r = await overlap((ctx) => services.extra(q, ctx));
			if (r.kind !== "done") throw new Error();
			const result = JSON.parse(r.value);
			if (result.state === "login") change("login");
			return result;
		},
		[services, overlap],
	);
	const load = useCallback(
		async (q: Request) => {
			wait(true);
			fail("");
			const r = await ask(q);
			change(r.state || "login");
			fail(r.error || "");
			wait(false);
		},
		[ask],
	);
	useEffect(() => {
		if (access) void load({ op: "status" });
	}, [access, load]);
	if (!access) return <p>iCloud access required.</p>;
	if (state === "ready")
		return (
			<Library
				workspace={workspace}
				extra={services ? extra : undefined}
				ask={ask}
				disconnect={() => void load({ op: "disconnect" })}
				expired={() => change("login")}
			/>
		);
	const code = state === "code";
	return (
		<div className={s.shell}>
			<header>
				<CloudIcon />
				<strong>iCloud</strong>
			</header>
			{error && <p role="alert">{error}</p>}
			{state !== "loading" && (
				<form
					key={state}
					onSubmit={(e) => {
						e.preventDefault();
						if (busy) return;
						const data = new FormData(e.currentTarget);
						void load({
							op: code ? "verify" : "login",
							email: String(data.get("email") || ""),
							secret: String(data.get("secret")),
						});
					}}
				>
					<h2>{code ? "Verify your account" : "Connect to iCloud"}</h2>
					<p>
						{code
							? "Enter the code from Apple."
							: "This unofficial client uses your Apple Account password, not an app password. Pi saves the session on this server, not your password. Use a private workspace. Check who can browse Photos and Drive and who can access additional services, including Notes and device locations."}
					</p>
					{!code && (
						<input
							disabled={busy}
							required
							name="email"
							autoComplete="username"
							placeholder="Apple Account email"
						/>
					)}
					<input
						required
						disabled={busy}
						name="secret"
						type="password"
						inputMode={code ? "numeric" : "text"}
						autoComplete={code ? "one-time-code" : "current-password"}
						placeholder={code ? "Verification code" : "Password"}
					/>
					<button disabled={busy} type="submit">
						{busy ? (code ? "Verifying…" : "Signing in…") : code ? "Verify" : "Sign in"}
					</button>
					{code && (
						<button disabled={busy} type="button" onClick={() => void load({ op: "disconnect" })}>
							Cancel
						</button>
					)}
				</form>
			)}
			{busy && <output>Contacting iCloud…</output>}
		</div>
	);
}
