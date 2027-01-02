import { Button } from "@earendil-works/elanor-react";
import { formatBytes } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon, ErrorLine, ImageIcon, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { type Client, useLoad } from "./client.ts";
import type { Photo } from "./contract.ts";
import { Download, Pager } from "./files-view.tsx";
export function Photos(client: Client) {
	const [offset, go] = useState(0);
	return <Gallery {...client} key={offset} offset={offset} go={go} />;
}
function Gallery({ held, manage, offset, go }: Client & { offset: number; go: (n: number) => void }) {
	const [index, select] = useState(-1);
	const { data, pending, error } = useLoad(held, (ctx) => manage.photos({ offset }, ctx));
	const item = data?.items[index];
	if (data && item)
		return (
			<>
				<div className={s.line}>
					<Button hierarchy="tertiary" onClick={() => select(-1)}>
						<ArrowBackIcon /> All photos
					</Button>
					<div className={s.nav}>
						<Button disabled={!index} hierarchy="secondary" onClick={() => select(index - 1)}>
							Previous
						</Button>
						<Button
							hierarchy="secondary"
							disabled={index === data.items.length - 1}
							onClick={() => select(index + 1)}
						>
							Next
						</Button>
					</div>
				</div>
				<Picture held={held} manage={manage} key={item.id} item={item} thumb={data.thumbs[index]} />
			</>
		);
	return (
		<>
			<h3>Photos · Newest first</h3>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading photos…</RowNote>}
			{data && (
				<>
					{!data.items.length && <RowNote>No photos. Check image access in PlainApp.</RowNote>}
					{data.thumbs.some((t) => !t) && (
						<RowNote>Some thumbnails are unavailable. Open the item for a full preview.</RowNote>
					)}
					<div className={s.gallery}>
						{data.items.map((v, i) => (
							<button className={s.photo} type="button" key={v.id} title={v.title} onClick={() => select(i)}>
								{data.thumbs[i] ? (
									<img alt={v.title} src={data.thumbs[i]} />
								) : (
									<>
										<ImageIcon />
										{v.title}
									</>
								)}
							</button>
						))}
					</div>
					<Pager offset={offset} size={12} go={go} more={data.more} />
				</>
			)}
		</>
	);
}
function Picture({ held, manage, item, thumb }: Client & { item: Photo; thumb: string }) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.preview({ id: item.id }, ctx));
	return (
		<>
			<div className={s.line}>
				<span>
					{item.title}
					<RowNote>
						{new Date(item.takenAt || item.updatedAt).toLocaleString()} · {formatBytes(Number(item.size))}
					</RowNote>
				</span>
				<Download held={held} manage={manage} size={Number(item.size)} path={item.path} />
			</div>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading preview…</RowNote>}
			{(data || thumb) && <img className={s.preview} src={data || thumb} alt={item.title} />}
			<RowNote>{item.path}</RowNote>
		</>
	);
}
