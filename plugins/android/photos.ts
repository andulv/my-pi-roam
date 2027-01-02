import { arr, int, obj } from "@earendil-works/pi-roam/v1";
import { Albums, Photo, type PhotoFilter } from "./contract.ts";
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
export async function albums(p: Phone) {
	return (await p.query(obj({ mediaBuckets: Albums }), `query Albums {mediaBuckets(type:IMAGE){id name itemCount}}`))
		.mediaBuckets;
}
// Plain Desktop lib/search.ts: quote a single filter value in the phone's query language.
function escapeQueryValue(value: string) {
	return value.replace(/[\\'"\s]/g, (c) => `\\${c}`);
}
export async function photos(p: Phone, offset: number, { query, album, sort }: PhotoFilter) {
	const text = escapeQueryValue(query);
	const q = [album && `bucket_id:${escapeQueryValue(album)}`, query.includes(":") ? `text:${text}` : text]
		.filter(Boolean)
		.join(" ");
	const { images: items, imageCount: total } = await p.query(
		obj({ images: arr(Photo), imageCount: int() }),
		`query Photos($offset:Int!,$query:String!,$sort:ImageSortBy!){
 images(query:$query,sortBy:$sort,offset:$offset,limit:12){id title path size bucketId takenAt createdAt updatedAt}
 imageCount(query:$query)
 }`,
		{ offset, query: q, sort },
	);
	const thumbs: string[] = [];
	if (items.length) {
		const fetch = await resources(p);
		for (let i = 0; i < items.length; i += 4) {
			const batch = await Promise.all(
				items.slice(i, i + 4).map(async (item) => {
					try {
						return image(
							await fetch(
								"MEDIA",
								item.id,
								`PREVIEW&size=SM&v=${encodeURIComponent(item.updatedAt)}`,
								384 * 1024,
							),
						);
					} catch (e) {
						if (e instanceof PhoneError && ["badReply", "tooLarge", "resourceDenied"].includes(e.key)) return "";
						throw e;
					}
				}),
			);
			thumbs.push(...batch);
		}
	}
	return { items, thumbs, total };
}
export async function preview(p: Phone, id: string) {
	return image(await (await resources(p))("MEDIA", id, "PREVIEW&size=LG", 5 * 1024 * 1024));
}
