// Google's MCP servers. They are stateless (MCP 2026-07-28): every request says who asks and that a person can be asked.
import { isRecord, type Json, records, text } from "./json.ts";
import { SERVICES, type Service } from "./services.ts";

const PROTOCOL = "2026-07-28";
const META = {
	"io.modelcontextprotocol/protocolVersion": PROTOCOL,
	// Google names the app by this when it asks the person.
	"io.modelcontextprotocol/clientInfo": { name: "Pi", version: "0.1.0" },
	// Without this Google leaves results out instead of asking.
	"io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
};

export class Unauthorized extends Error {}
/** `sure`: nothing was done. Otherwise a change may have happened although no answer came. */
export class McpProblem extends Error {
	readonly sure: boolean;
	constructor(message: string, sure: boolean) {
		super(message);
		this.sure = sure;
	}
}

export type Tool = {
	readonly service: Service;
	readonly name: string;
	readonly description: string;
	/** Its parameters as JSON Schema, as text. */
	readonly schema: string;
	readonly reads: boolean;
};
/** Google's question before a call goes on. `state` ties the answer to exactly this call. */
export type Question = {
	readonly key: string;
	readonly field: string;
	readonly message: string;
	readonly title: string;
	readonly choices: { readonly value: string; readonly label: string }[];
	readonly state: string;
};
export type Answer = Pick<Question, "key" | "field" | "state"> & { readonly choice: string };
export type Round =
	| { readonly kind: "done"; readonly value: unknown }
	| { readonly kind: "ask"; readonly question: Question }
	| { readonly kind: "failed"; readonly text: string };

let nextId = 1;

/** The answer to request `id`, sent as JSON or as an event stream. */
function answerIn(body: string, id: number): Json | undefined {
	const parts = body.trimStart().startsWith("{")
		? [body]
		: body.split(/\r?\n\r?\n/).map((event) =>
				event
					.split(/\r?\n/)
					.filter((line) => line.startsWith("data:"))
					.map((line) => line.slice(5))
					.join("\n"),
			);
	for (const part of parts)
		try {
			const message: unknown = JSON.parse(part);
			if (isRecord(message) && message.id === id) return message;
		} catch {
			// Not a message.
		}
	return undefined;
}

async function request(service: Service, token: string, method: string, params: Json, signal?: AbortSignal) {
	const id = nextId++;
	const limit = AbortSignal.timeout(120_000);
	let response: Response;
	let body: string;
	try {
		response = await fetch(SERVICES[service].url, {
			method: "POST",
			headers: {
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				// Google refuses a request whose headers don't repeat what its body asks for.
				"MCP-Protocol-Version": PROTOCOL,
				"Mcp-Method": method,
				...(text(params.name) ? { "Mcp-Name": text(params.name) } : {}),
			},
			body: JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: META } }),
			// The token goes to this address and nowhere else.
			redirect: "error",
			signal: signal ? AbortSignal.any([signal, limit]) : limit,
		});
		body = await response.text();
	} catch (error) {
		signal?.throwIfAborted();
		throw new McpProblem(`${SERVICES[service].title} can't be reached (${(error as Error).message}).`, false);
	}
	if (response.status === 401) throw new Unauthorized();
	const answer = answerIn(body, id);
	if (answer && isRecord(answer.result)) return answer.result;
	const said = answer && isRecord(answer.error) ? text(answer.error.message) : "";
	throw new McpProblem(
		said || `${SERVICES[service].title} answered with status ${response.status}.`,
		response.status < 500,
	);
}

/** A result's fields in one line: what a script can read from it. */
function shapeOf(schema: unknown, defs: Json, depth = 0): string {
	if (!isRecord(schema)) return "unknown";
	const name = text(schema.$ref).split("/").pop();
	if (name) return depth > 2 ? name : shapeOf(defs[name], defs, depth + 1);
	if (schema.type === "array") return `${shapeOf(schema.items, defs, depth)}[]`;
	const fields = isRecord(schema.properties) ? Object.entries(schema.properties) : [];
	if (fields.length === 0) return text(schema.type) || "unknown";
	return `{ ${fields.map(([key, value]) => `${key}: ${shapeOf(value, defs, depth + 1)}`).join(", ")} }`;
}

/** The tools as Google describes them now. It lists them without a sign-in. */
export async function listTools(service: Service): Promise<Tool[]> {
	const tools: Tool[] = [];
	let cursor = "";
	do {
		const page = await request(service, "", "tools/list", cursor ? { cursor } : {});
		for (const tool of records(page.tools)) {
			if (!text(tool.name) || !isRecord(tool.inputSchema)) continue;
			const output = isRecord(tool.outputSchema) ? tool.outputSchema : undefined;
			const shape = output && shapeOf(output, isRecord(output.$defs) ? output.$defs : {});
			tools.push({
				service,
				name: text(tool.name),
				description: text(tool.description).trim() + (shape ? `\n\nReturns ${shape}.` : ""),
				schema: JSON.stringify(tool.inputSchema),
				// Whatever doesn't say that it only reads counts as a change.
				reads: isRecord(tool.annotations) && tool.annotations.readOnlyHint === true,
			});
		}
		cursor = text(page.nextCursor);
	} while (cursor);
	return tools;
}

function questionIn(result: Json): Question | undefined {
	const [key, asked] = Object.entries(isRecord(result.inputRequests) ? result.inputRequests : {})[0] ?? [];
	const params = isRecord(asked) && isRecord(asked.params) ? asked.params : {};
	const schema = isRecord(params.requestedSchema) ? params.requestedSchema : {};
	const [field, about] = Object.entries(isRecord(schema.properties) ? schema.properties : {})[0] ?? [];
	if (!key || !field || !isRecord(about) || !Array.isArray(about.enum)) return undefined;
	const names = Array.isArray(about.enumNames) ? about.enumNames : [];
	return {
		key,
		field,
		message: text(params.message),
		title: text(about.title),
		choices: about.enum.map((value, at) => ({ value: String(value), label: text(names[at]) || String(value) })),
		state: text(result.requestState),
	};
}

/** The parsed answer: Google sends it as fields, as JSON in text, or as plain words. */
function valueIn(result: Json): unknown {
	if (result.structuredContent !== undefined) return result.structuredContent;
	const file = records(result.content).find((block) => isRecord(block.resource) && text(block.resource.blob));
	if (file && isRecord(file.resource)) return { content: file.resource.blob, mimeType: file.resource.mimeType };
	const words = records(result.content)
		.map((block) => text(block.text))
		.join("\n");
	try {
		return JSON.parse(words);
	} catch {
		return { text: words };
	}
}

export async function callTool(
	service: Service,
	token: string,
	name: string,
	args: Json,
	answer?: Answer,
	signal?: AbortSignal,
): Promise<Round> {
	const answered = answer && {
		requestState: answer.state,
		inputResponses: {
			[answer.key]: answer.choice
				? { action: "accept", content: { [answer.field]: answer.choice } }
				: { action: "decline" },
		},
	};
	const result = await request(service, token, "tools/call", { name, arguments: args, ...answered }, signal);
	if (result.resultType === "input_required") {
		const question = questionIn(result);
		return question
			? { kind: "ask", question }
			: { kind: "failed", text: "Google asked something Pi can't show, so nothing was done." };
	}
	const value = valueIn(result);
	if (result.isError !== true) return { kind: "done", value };
	return { kind: "failed", text: isRecord(value) && text(value.text) ? text(value.text) : JSON.stringify(value) };
}
