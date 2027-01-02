import { arr, obj } from "@earendil-works/pi-roam/v1";
import { Photo } from "./contract.ts";
import { resources } from "./files.ts";
import { type Phone, PhoneError } from "./plainapp.ts";

function image(data: Buffer) {
	if (data.length < 12) throw new PhoneError("badReply");
	const kind =
		data[0] === 255 && data[1] === 216
			? "jpeg"
			: data.readUInt32BE(0) === 0x89504e47
				? "png"
				: data.toString("ascii", 8, 12) === "WEBP"
					? "webp"
					: data.toString("ascii", 0, 3) === "GIF"
						? "gif"
						: "";
	if (!kind) throw new PhoneError("badReply");
	return `data:image/${kind};base64,${data.toString("base64")}`;
}
export async function photos(p: Phone, offset: number) {
	const { images } = await p.query(
		obj({ images: arr(Photo) }),
		`query Photos($offset:Int!){images(query:"",sortBy:TAKEN_AT_DESC,offset:$offset,limit:13){id title path size takenAt updatedAt}}`,
		{ offset },
	);
	const items = images.slice(0, 12),
		thumbs: string[] = [];
	if (items.length) {
		const fetch = await resources(p);
		for (let i = 0; i < items.length; i += 4) {
			const batch = await Promise.all(
				items.slice(i, i + 4).map(async (item) => {
					try {
						return image(await fetch("MEDIA", item.id, "PREVIEW&size=SM", 384 * 1024));
					} catch (e) {
						if (e instanceof PhoneError && ["badReply", "tooLarge", "resourceDenied"].includes(e.key)) return "";
						throw e;
					}
				}),
			);
			thumbs.push(...batch);
		}
	}
	return { items, thumbs, more: images.length > 12 };
}
export async function preview(p: Phone, id: string) {
	return image(await (await resources(p))("MEDIA", id, "PREVIEW&size=LG", 5 * 1024 * 1024));
}
