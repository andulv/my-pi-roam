import { randomBytes } from "node:crypto";
import { obj, str } from "@earendil-works/pi-roam/v1";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { Entries, Media, type MediaKind, maxDownload, Volumes } from "./contract.ts";
import { type Phone, PhoneError } from "./plainapp.ts";

function shared(path: string) {
	return /^\/(storage|sdcard)(\/|$)/.test(path) && !path.includes("\0") && !path.split("/").includes("..");
}
export async function storage(p: Phone) {
	const { volumes } = await p.query(
		obj({ volumes: Volumes }),
		`query Storage {volumes {path name driveType isAvailable}}`,
	);
	return volumes.filter((v) => v.isAvailable && shared(v.path));
}
export async function entries(p: Phone, args: { root: string; offset: number; recent: boolean }) {
	if (!shared(args.root)) throw new PhoneError("denied");
	const sort = args.recent ? "UPDATED_AT_DESC" : "NAME_ASC";
	const { files } = await p.query(
		obj({ files: Entries }),
		`query Files($root:String!,$offset:Int!){files(root:$root,query:"",sortBy:${sort},limit:41,offset:$offset){path name size isDir updatedAt}}`,
		{ root: args.root, offset: args.offset },
	);
	return files;
}
// PlainApp /fs session resource format. Only Pi ever sees the private URL or the session URL key.
export async function resources(p: Phone) {
	const { app } = await p.query(obj({ app: obj({ urlToken: str() }) }), `query Resources {app {urlToken}}`);
	const key = Buffer.from(app.urlToken, "base64");
	if (key.length !== 32) throw new PhoneError("badReply");
	// Plain Desktop currentResourceScope() uses the caller’s c-id. app.clientId identifies the phone.
	const scope = `c.${p.clientId}`;
	return (type: "FILE" | "MEDIA", id: string, action: string, limit: number) => {
		if (type === "FILE" && !shared(id)) throw new PhoneError("denied");
		const nonce = randomBytes(24);
		const box = xchacha20poly1305(key, nonce, Buffer.from(`FS.${scope}`));
		const payload = box.encrypt(Buffer.from(JSON.stringify({ type, id })));
		return p.resource(`${scope}.${Buffer.concat([nonce, payload]).toString("base64url")}`, action, limit);
	};
}
export async function download(p: Phone, path: string) {
	return (await resources(p))("FILE", path, "DOWNLOAD", maxDownload);
}
export async function media(p: Phone, kind: MediaKind, offset: number) {
	const field = { Videos: "videos", Audio: "audios", Documents: "docs" }[kind];
	const { items } = await p.query(
		obj({ items: Media }),
		`query Library($offset:Int!){items:${field}(query:"",offset:$offset,limit:31,sortBy:UPDATED_AT_DESC){id title path size updatedAt}}`,
		{ offset },
	);
	return items;
}
