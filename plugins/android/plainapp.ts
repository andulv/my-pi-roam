import { Agent, request } from "node:https";
import { connect } from "node:tls";
import { endpoint, fingerprint, type Login, valid } from "./connection.ts";
import type { Status } from "./contract.ts";

export class PhoneError extends Error {
	readonly key: "invalid" | "pinWrong" | "offline" | "denied" | "badReply" | "missing";
	constructor(key: PhoneError["key"]) {
		super(key);
		this.key = key;
	}
}
const appFields = "app { deviceName capabilities access }";
const details = "deviceStatus { batteryLevel charging storageAvailable }";
const record = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);
function labels(value: unknown) {
	if (
		!Array.isArray(value) ||
		value.length > 128 ||
		!value.every((v) => typeof v === "string" && /^[A-Z0-9_]{1,64}$/.test(v))
	)
		throw new PhoneError("badReply");
	return value as string[];
}
function decode(reply: unknown, start: number): Status {
	if (!record(reply) || !record(reply.data) || !record(reply.data.app)) throw new PhoneError("badReply");
	const { app, deviceStatus } = reply.data;
	if (typeof app.deviceName !== "string" || !app.deviceName.trim() || app.deviceName.length > 180)
		throw new PhoneError("badReply");
	const info = record(deviceStatus) ? deviceStatus : {};
	const battery = info.batteryLevel;
	const bytes =
		typeof info.storageAvailable === "string" && /^\d+$/.test(info.storageAvailable)
			? Number(info.storageAvailable)
			: info.storageAvailable;
	return {
		name: app.deviceName,
		features: labels(app.capabilities),
		access: labels(app.access),
		ms: Math.round(performance.now() - start),
		battery:
			typeof battery === "number" && battery >= 0 && battery <= 100
				? `${battery}%${info.charging === true ? " ⚡" : ""}`
				: "—",
		space: typeof bytes === "number" && bytes >= 0 ? `${(bytes / 1e9).toFixed(1)} GB` : "—",
	};
}

// Connect first, then hand exactly the verified socket to a one-shot HTTP client.
// Never allow a fallback connection, forward a redirect or surface a raw server error.
export async function probe(host: string, pin: string, login: Login): Promise<Status> {
	const target = endpoint(host);
	const expected = fingerprint(pin);
	if (!target || !expected || !valid(login)) throw new PhoneError("invalid");
	const start = performance.now();
	const signal = AbortSignal.timeout(10000);
	const options = {
		...target,
		// Only the fixed tunnel alias may target loopback. No arbitrary local ports.
		host: target.host === "chisel" ? "127.0.0.1" : target.host,
		family: 4,
		servername: "localhost",
		minVersion: "TLSv1.2" as const,
		rejectUnauthorized: false,
		signal,
	};
	async function query(fields: string) {
		const socket = connect(options);
		const agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
		try {
			await new Promise<void>((resolve, reject) => {
				socket.once("secureConnect", resolve);
				socket.once("error", reject);
			});
			if (fingerprint(socket.getPeerCertificate().fingerprint256 ?? "") !== expected)
				throw new PhoneError("pinWrong");
			agent.createConnection = () => socket;
			const body = JSON.stringify({ query: `query DeviceCheck { ${fields} }` });
			return await new Promise<unknown>((resolve, reject) => {
				const req = request(
					{
						host: "localhost",
						port: 8443,
						path: "/graphql",
						method: "POST",
						agent,
						signal,
						headers: {
							"Content-Type": "application/json",
							"Content-Length": Buffer.byteLength(body),
							"c-id": login.clientId,
							Authorization: `Bearer ${login.token}`,
						},
					},
					async (res) => {
						try {
							if (res.statusCode === 401 || res.statusCode === 403) throw new PhoneError("denied");
							if (res.statusCode !== 200) throw new PhoneError("badReply");
							const chunks: Buffer[] = [];
							let total = 0;
							for await (const chunk of res) {
								total += chunk.length;
								if (total > 65536) throw new PhoneError("badReply");
								chunks.push(chunk);
							}
							resolve(JSON.parse(Buffer.concat(chunks).toString()));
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
	try {
		let reply = await query(`${appFields} ${details}`);
		// Older PlainApp builds may not expose deviceStatus. Retry only the documented basic query.
		if (
			record(reply) &&
			!reply.data &&
			Array.isArray(reply.errors) &&
			reply.errors.some(
				(e) =>
					record(e) &&
					typeof e.message === "string" &&
					/deviceStatus|batteryLevel|storageAvailable/.test(e.message),
			)
		)
			reply = await query(appFields);
		return decode(reply, start);
	} catch (error) {
		throw error instanceof PhoneError ? error : new PhoneError("offline");
	}
}
