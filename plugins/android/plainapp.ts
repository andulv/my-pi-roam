import { Agent, request } from "node:https";
import { connect } from "node:tls";
import { bool, checkValue, int, obj, type Schema, type Static, str } from "@earendil-works/pi-roam/v1";
import { type Endpoint, fingerprint, type Login, phoneNumber, valid } from "./connection.ts";
import {
	ClipboardPage,
	categories,
	clipPageSize,
	DeviceInfo,
	DeviceStatus,
	Features,
	type Status,
} from "./contract.ts";

export class PhoneError extends Error {
	readonly key:
		| "badSms"
		| "uncertain"
		| "tooLarge"
		| "invalid"
		| "pinWrong"
		| "offline"
		| "denied"
		| "resourceDenied"
		| "badReply"
		| "rejected"
		| "missing"
		| "noRoute"
		| "lanOnly"
		| "chiselMissing"
		| "chiselUnavailable"
		| "forwardMissing"
		| "forwardOffline";
	constructor(key: PhoneError["key"]) {
		super(key);
		this.key = key;
	}
}
const record = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);
// Connect first, then hand exactly the verified socket to a one-shot HTTP client.
// Never allow a fallback connection, forward a redirect or surface a raw server error.
export function phone(target: Endpoint, pin: string, login: Login) {
	const expected = fingerprint(pin);
	if (!expected || !valid(login)) throw new PhoneError("invalid");

	const options = {
		...target,
		family: 4,
		servername: "localhost",
		minVersion: "TLSv1.2" as const,
		rejectUnauthorized: false,
	};
	async function exchange(path: string, body?: string, limit = 1024 * 1024) {
		const signal = AbortSignal.timeout(15000);
		const tlsOptions = { ...options, signal };
		const socket = connect(tlsOptions);
		const agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
		try {
			await new Promise<void>((resolve, reject) => {
				socket.once("secureConnect", resolve);
				socket.once("error", reject);
			});
			if (fingerprint(socket.getPeerCertificate().fingerprint256 ?? "") !== expected)
				throw new PhoneError("pinWrong");
			agent.createConnection = () => socket;

			return await new Promise<Buffer>((resolve, reject) => {
				const req = request(
					{
						host: "localhost",
						port: 8443,
						path,
						method: body ? "POST" : "GET",
						agent,
						signal,
						headers: body
							? {
									"Content-Type": "application/json",
									"Content-Length": Buffer.byteLength(body),
									"c-id": login.clientId,
									Authorization: `Bearer ${login.token}`,
								}
							: {},
					},
					async (res) => {
						try {
							if (res.statusCode === 401 || res.statusCode === 403)
								throw new PhoneError(body ? "denied" : "resourceDenied");
							if (res.statusCode !== 200) throw new PhoneError("badReply");
							const chunks: Buffer[] = [];
							let total = 0;
							for await (const chunk of res) {
								total += chunk.length;
								if (total > limit) throw new PhoneError(body ? "badReply" : "tooLarge");
								chunks.push(chunk);
							}
							resolve(Buffer.concat(chunks));
						} catch (error) {
							reject(error instanceof PhoneError ? error : new PhoneError("badReply"));
						}
					},
				);
				req.on("error", reject);
				req.end(body);
			});
		} finally {
			agent.destroy();
			socket.destroy();
		}
	}
	async function query<S extends Schema>(schema: S, query: string, variables: object = {}): Promise<Static<S>> {
		let reply: unknown;
		try {
			reply = JSON.parse((await exchange("/graphql", JSON.stringify({ query, variables }))).toString());
		} catch (error) {
			if (error instanceof PhoneError) throw error;
			throw new PhoneError(error instanceof SyntaxError ? "badReply" : "offline");
		}
		if (!record(reply)) throw new PhoneError("badReply");
		if (Array.isArray(reply.errors) && reply.errors.length) throw new PhoneError("rejected");
		if (checkValue(schema, reply.data)) throw new PhoneError("badReply");
		return reply.data as Static<S>;
	}
	async function resource(id: string, action: string, limit: number) {
		try {
			return await exchange(`/fs?id=${encodeURIComponent(id)}&action=${action}`, undefined, limit);
		} catch (e) {
			throw e instanceof PhoneError ? e : new PhoneError("offline");
		}
	}
	return { query, resource, clientId: login.clientId };
}
export type Phone = ReturnType<typeof phone>;
const app = obj({ deviceName: str({ max: 180 }), capabilities: Features, access: Features });
export async function probe(p: Phone): Promise<Status> {
	const start = performance.now();
	const data = await p.query(
		obj({ app, deviceInfo: DeviceInfo, deviceStatus: DeviceStatus }),
		`query DeviceCheck {
 app {deviceName capabilities access}
 deviceInfo {manufacturer model osName osVersion appVersion totalMemory totalStorage}
 deviceStatus {batteryLevel charging storageAvailable memoryAvailable uptimeSec}
 }`,
	);
	return {
		name: data.app.deviceName,
		access: data.app.access,
		features: data.app.capabilities,
		ms: Math.round(performance.now() - start),
		info: data.deviceInfo,
		health: data.deviceStatus,
	};
}
export async function counts(p: Phone) {
	const { app: a } = await p.query(obj({ app }), `query Access { app {deviceName capabilities access} }`);
	const enabled = categories.filter(
		([, key, permission]) =>
			(!permission || a.access.includes(permission)) &&
			(key !== "package" || a.capabilities.includes("PACKAGES")) &&
			(!["sms", "call", "contact"].includes(key) || a.capabilities.includes("TELEPHONY")),
	);
	const fields = enabled.map(([, key]) => `${key}: ${key}Count(query: "")`).join(" ");
	const data = await p.query(
		obj(Object.fromEntries(enabled.map(([, key]) => [key, int()]))),
		`query Totals { ${fields} }`,
	);
	return enabled.map(([label, key]) => ({ label, count: data[key] }));
}
export function clipboardHistory(p: Phone, offset: number) {
	return p.query(
		ClipboardPage,
		`query ClipboardHistory($offset:Int!,$limit:Int!) {
 items: clipboardItems(query:"",offset:$offset,limit:$limit) {id text sensitive createdAt}
 total: clipboardItemCount(query:"")
 }`,
		{ offset, limit: clipPageSize },
	);
}
export async function clipboard(p: Phone, text: string) {
	const result = await p.query(
		obj({ setClipboard: bool() }),
		`mutation Copy($text:String!){setClipboard(text:$text)}`,
		{ text },
	);
	if (!result.setClipboard) throw new PhoneError("rejected");
	return true;
}
export async function dialer(p: Phone, number: string) {
	if (!number || phoneNumber(number) !== number) throw new PhoneError("invalid");
	const result = await p.query(
		obj({ call: bool() }),
		`mutation Dial($number:String!){call(number:$number,showDialer:true)}`,
		{ number },
	);
	if (!result.call) throw new PhoneError("rejected");
	return true;
}
