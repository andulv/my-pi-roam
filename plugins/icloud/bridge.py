"""One sequential stdin/stdout worker per iCloud thing. Never log requests."""

import base64
import hashlib
import json
import logging
import os
import secrets
import shutil
import sys
from collections import OrderedDict
from copy import copy
from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from itertools import islice
from pathlib import Path
from time import monotonic
from zipfile import ZipFile

from pyicloud import PyiCloudService
from pyicloud.exceptions import PyiCloudFailedLoginException, PyiCloudServiceUnavailable
from pyicloud.services.notes.exceptions import NoteLockedError, NotesZoneNotFoundError
from pyicloud.services.notes.models.dto import Attachment
from pyicloud.services.photos.service import (
    _ASSET_DATE_LIST_TYPES,
    DirectionEnum,
    PhotoAlbumFolder,
    SmartPhotoAlbum,
    record_field_value,
)
from pyicloud.services.reminders.exceptions import RemindersZoneNotFoundError

logging.disable(logging.CRITICAL)
os.umask(0o077)
CHUNK = 384 * 1024
LIMIT = 64 * 1024 * 1024


class Cloud:
    def __init__(self, root):
        self.root = root
        self.account = root / "account"
        self.objects = OrderedDict()
        self.thumbs = OrderedDict()
        self.api = self.challenge = None
        self.transfers = OrderedDict()
        self.streams = {}
        self.albums = {}

    def remember(self, obj):
        key = secrets.token_hex(12)
        self.objects[key] = obj
        if len(self.objects) > 6000:
            self.objects.popitem(last=False)
        return key

    def client(self, email, password=None):
        return PyiCloudService(
            email,
            password,
            cookie_directory=str(self.root / "session"),
            authenticate=password is not None,
            refresh_interval=None,
            with_family=False,
            locate=False,
        )

    def connect(self, api):
        if api.requires_2sa or api.requires_2fa:
            return {
                "state": "login",
                "error": "Additional verification required. Sign in again.",
            }
        self.api = api
        self.account.write_text(api._apple_id)
        return {"state": "ready"}

    def request(self, q):
        try:
            return self.dispatch(q)
        except RemindersZoneNotFoundError:
            return {
                "error": "No iCloud Reminders database is available. Check that Reminders is enabled for this Apple Account."
            }
        except NotesZoneNotFoundError:
            return {"error": "Notes isn't set up for this iCloud account."}
        except NoteLockedError:
            return {"error": "This note is locked. Open it in Apple Notes."}
        except (PyiCloudFailedLoginException, PyiCloudServiceUnavailable):
            if self.api is None:
                return {
                    "state": "login",
                    "error": "Apple couldn't sign you in. Check your account and try again.",
                }
            return {
                "error": "Apple didn't grant this session access to this service. Other iCloud sections may still work."
            }

    def dispatch(self, q):
        op = q["op"]
        if op in ("login", "disconnect"):
            self.__init__(self.root)
            if self.root.exists():
                shutil.rmtree(self.root)
            if op == "disconnect":
                return {"state": "login"}
            self.root.mkdir(parents=True, mode=0o700)
            api = self.client(q["email"].strip(), q["secret"])
            api._password_raw = None
            if api.requires_2fa:
                if api.security_key_names or not api.request_2fa_code():
                    return {
                        "state": "login",
                        "error": "Unable to request a verification code.",
                    }
                self.challenge = api
                return {"state": "code"}
            return self.connect(api)
        if op == "verify":
            api, self.challenge = self.challenge, None
            if not api or not api.validate_2fa_code(q["secret"].strip()):
                return {
                    "state": "login",
                    "error": "Verification failed. Sign in again.",
                }
            return self.connect(api)
        if not self.api:
            if self.challenge:
                return {"state": "code"}
            if not self.account.exists():
                return {"state": "login"}
            api = self.client(self.account.read_text())
            if not api._try_reuse_cached_session(False, False):
                return {"state": "login", "error": "Session expired. Sign in again."}
            api._update_state()
            self.api = api
        if op == "status":
            return {"state": "ready"}
        key = q.get("key", "")
        if op == "devices":
            return self.devices()
        if op == "find":
            return self.find_devices(q)
        if op == "family":
            return self.family()
        if op == "aliases":
            return self.aliases()
        if op == "notes":
            return self.notes()
        if op == "folder":
            return self.note_summaries(key)
        if op == "note":
            return self.note(key)
        if op == "reminders":
            return self.reminders()
        if op in ("tasks", "completed"):
            return self.tasks(key, op)
        if op == "trash":
            return self.trash(q)
        if op == "invites":
            return self.invites()
        if op == "calendar":
            return self.calendar(key)
        if op == "storage":
            return self.storage(q)
        if op == "drive":
            return self.drive(key, q)
        if op == "shared":
            return self.shared(q)
        if op == "albums":
            return self.list_albums(q)
        if op in ("next", "browse"):
            return self.browse(key, q, op)
        if op == "resources":
            return self.resources(key)
        if op == "stream":
            return self.start_download(q)
        if op == "pull":
            return self.read_download(key)
        return self.preview(op, key)

    def devices(self):
        account = self.api.account
        entries = [
            {
                "name": "Find My devices",
                "detail": "Last reported location and battery · no tracking",
                "request": {"op": "find"},
            }
        ]
        for d in account.devices:
            entries.append(
                {
                    "name": d.get("name") or "Apple device",
                    "detail": " · ".join(
                        filter(None, [d.get("modelDisplayName"), d.get("osVersion")])
                    ),
                }
            )
        return {
            "notice": "Registered devices · cached for this connection",
            "entries": entries,
        }

    def find_devices(self, q):
        devices = self.api.devices
        if q.get("refresh"):
            devices.refresh(locate=False)
        entries = []
        for device in devices.devices.values():
            data = device.status(["location"])
            fields = [data.get("deviceDisplayName")]
            battery = data.get("batteryLevel")
            if isinstance(battery, (float, int)) and 0 <= battery <= 1:
                fields.append(f"Battery {battery:.0%}")
            loc = data.get("location") or {}
            if loc.get("latitude") is not None and loc.get("longitude") is not None:
                fields.append(f"{loc['latitude']:.6f}, {loc['longitude']:.6f}")
                if loc.get("horizontalAccuracy") is not None:
                    fields.append(f"±{loc['horizontalAccuracy']:.0f} m")
                if loc.get("timeStamp"):
                    fields.append(
                        datetime.fromtimestamp(loc["timeStamp"] / 1000, UTC).strftime(
                            "%Y-%m-%d %H:%M UTC"
                        )
                    )
                if loc.get("isOld"):
                    fields.append("Stale location")
            else:
                fields.append("No reported location")
            entries.append(
                {
                    "name": data.get("name") or "Device",
                    "detail": " · ".join(filter(None, fields)),
                }
            )
        return {
            "entries": entries,
            "notice": "Last report only. Refresh asks iCloud, not the devices. No family devices requested.",
        }

    def family(self):
        entries = [
            {
                "name": m.full_name or m.first_name or "Family member",
                "detail": " · ".join(
                    filter(
                        None,
                        [
                            m.apple_id,
                            "Parent or guardian" if m.has_parental_privileges else None,
                            "Ask to Buy" if m.has_ask_to_buy_enabled else None,
                        ],
                    )
                ),
            }
            for m in self.api.account.family
        ]
        return {
            "entries": entries,
            "notice": f"{len(entries)} family members · cached for this connection",
        }

    def aliases(self):
        entries = []
        for alias in self.api.hidemyemail:
            status = (
                "Active"
                if alias.get("isActive")
                else "Inactive"
                if alias.get("isActive") is False
                else None
            )
            entries.append(
                {
                    "name": alias.get("hme") or "Alias",
                    "detail": " · ".join(
                        filter(None, [alias.get("label"), status, alias.get("note")])
                    ),
                }
            )
        return {"entries": entries, "notice": f"{len(entries)} aliases"}

    def notes(self):
        folders = list(self.api.notes.folders())
        names = {f.id: f.name for f in folders}
        entries = [
            {
                "name": "Recent notes",
                "detail": "Latest 50",
                "request": {"op": "folder"},
            }
        ]
        for f in folders:
            entries.append(
                {
                    "name": f.name or "Untitled folder",
                    "detail": names.get(f.parent_id),
                    "request": {"op": "folder", "key": self.remember(f)},
                }
            )
        return {"entries": entries, "notice": "Private iCloud notes · read-only"}

    def note_summaries(self, key):
        notes = self.api.notes
        batch = (
            notes.in_folder(self.objects[key].id, limit=201)
            if key
            else notes.recents(limit=50)
        )
        entries = []
        for n in batch:
            if n.is_deleted:
                continue
            entry = {
                "name": n.title or "Untitled note",
                "detail": " · ".join(
                    filter(
                        None,
                        [
                            str(n.modified_at or "")[:16],
                            n.folder_name,
                            "Locked" if n.is_locked else (n.snippet or "")[:115],
                        ],
                    )
                ),
            }
            if not n.is_locked:
                entry["request"] = {"op": "note", "key": self.remember(n)}
            entries.append(entry)
        return {
            "entries": entries[:200],
            "notice": "Showing the latest 200 notes." if len(entries) > 200 else None,
        }

    def note(self, key):
        summary = self.objects[key]
        note = self.api.notes.get(summary.id, with_attachments=True)
        if note.is_locked or note.is_deleted:
            return {"error": "Note is no longer available."}
        entries = [
            {
                "name": "Plain text",
                "detail": str(note.modified_at or "")[:16],
                "body": note.text or "No plain text.",
            }
        ]
        for a in note.attachments or []:
            entries.append(
                {
                    "name": a.filename or "Attachment",
                    "detail": a.uti,
                    "size": a.size,
                    "file": self.remember(a) if a.download_url else None,
                }
            )
        return {"entries": entries}

    def reminders(self):
        return {
            "entries": [
                {
                    "name": item.title or "Untitled list",
                    "detail": item.scope,
                    "request": {"op": "tasks", "key": self.remember(item)},
                }
                for item in self.api.reminders.lists()
                if not item.deleted and not item.is_group
            ]
        }

    def tasks(self, key, op):
        full = op == "completed"
        snapshot = self.api.reminders.list_reminders(
            self.objects[key],
            include_completed=full,
            download_assets=False,
            max_reminders=301,
        )
        entries = []
        if not full:
            entries.append(
                {
                    "name": "Include completed reminders",
                    "request": {"op": "completed", "key": key},
                }
            )
        for task in snapshot.reminders[:300]:
            due = task.due_date
            tags = [
                "#" + snapshot.hashtags[t].name
                for t in task.hashtag_ids
                if t in snapshot.hashtags
            ]
            detail = [
                "Due "
                + (
                    str(due.date())
                    if task.all_day
                    else due.isoformat(" ", timespec="minutes")
                )
                if due
                else None,
                "Flagged" if task.flagged else None,
                "Repeats" if task.recurrence_rule_ids else None,
                "Subtask" if task.parent_reminder_id else None,
                *tags,
            ]
            entries.append(
                {
                    "name": ("✓ " if task.completed else "") + task.title,
                    "detail": " · ".join(filter(None, detail)),
                    "body": task.desc,
                }
            )
        count = len(snapshot.reminders)
        return {
            "entries": entries,
            "notice": ("All" if full else "Open")
            + " reminders · "
            + ("first 300" if count > 300 else str(count)),
        }

    def trash(self, q):
        drive = self.api.drive
        if q.get("refresh"):
            drive.refresh_trash()
        return {
            "notice": "Recently deleted from Drive · listing only, no restore or permanent delete.",
            "entries": [
                {
                    "name": n.name,
                    "detail": str(n.date_modified or "")[:16],
                    "size": n.size,
                }
                for n in drive.trash.get_children()
            ],
        }

    def invites(self):
        entries = []
        for event in self.api.invites.events():
            when = event.time.start if event.time else None
            place = event.place
            status = (
                "Cancelled"
                if event.is_cancelled
                else "Draft"
                if not event.is_published
                else None
            )
            detail = [
                status,
                when.isoformat(" ", timespec="minutes") if when else None,
                event.host_display_name,
                (place.title or place.city) if place else None,
            ]
            entries.append(
                {
                    "name": event.title or "Untitled event",
                    "detail": " · ".join(filter(None, detail)),
                    "body": event.notes,
                }
            )
        return {"entries": entries}

    def calendar(self, key):
        start = (
            datetime.fromisoformat(key + "-01T00:00:00+00:00")
            if key
            else datetime.now(UTC).replace(
                day=1, hour=0, minute=0, second=0, microsecond=0
            )
        )
        end = (start + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        events = self.api.calendar.get_events(start, end, as_objs=True)
        entries = []
        for event in sorted(events, key=lambda e: str(e.start_date)):
            time = (
                str(event.start_date)[:10] + " · All day"
                if event.all_day
                else str(event.start_date)[:16] + " – " + str(event.end_date)[:16]
            )
            entries.append(
                {
                    "name": event.title or "Untitled event",
                    "detail": " · ".join(
                        filter(None, [time, event.tz, event.location])
                    ),
                }
            )
        return {
            "entries": entries,
            "notice": f"{len(entries)} events · ordered locally by start time",
            "month": start.strftime("%Y-%m"),
        }

    def storage(self, q):
        account = self.api.account
        store = account.refresh_storage() if q.get("refresh") else account.storage
        usage = store.usage
        return {
            "used": usage.used_storage_in_bytes,
            "capacity": usage.total_storage_in_bytes,
            "entries": [
                {"name": v.label or v.key, "size": v.usage_in_bytes}
                for v in store.usages_by_media.values()
            ],
        }

    def drive(self, key, q):
        folder = self.objects[key] if key else self.api.drive.root
        nodes = folder.get_children(force=bool(q.get("refresh")))
        rows = [
            {
                "key": self.remember(n),
                "name": n.name,
                "folder": n.type in ("folder", "app_library", "app-library"),
                "size": n.size,
                "date": str(n.date_modified or "")[:16],
                "changed": str(getattr(n, "date_changed", None) or "")[:16],
                "lastOpen": str(getattr(n, "date_last_open", None) or "")[:16],
            }
            for n in nodes
        ]
        return {
            "rows": sorted(rows, key=lambda r: (not r["folder"], r["name"].casefold()))
        }

    def shared(self, q):
        photos = self.api.photos
        rows = []
        warnings = []

        def shared(source, album, name, stream):
            token = "shared-" + hashlib.sha256(source.encode()).hexdigest()[:24]
            self.albums[token] = album
            rows.append(
                {
                    "key": token,
                    "name": name,
                    "shared": True,
                    "dated": not stream,
                    "fixed": stream,
                    "public": bool(getattr(album, "is_public", False)),
                }
            )

        try:
            for source, library in photos.libraries.items():
                if getattr(library, "scope", None) == "shared-library":
                    n = len(rows) + 1
                    shared(
                        source,
                        library.all,
                        "Shared Library" if n == 1 else f"Shared Library {n}",
                        False,
                    )
        except Exception:  # noqa: BLE001 - albums may remain available independently
            warnings.append("Shared Library unavailable.")
        try:
            stream = photos.libraries.get("shared")
            if stream is not None:
                for album in (
                    stream.refresh_albums() if q.get("refresh") else stream.albums
                ):
                    shared(
                        "stream:" + album.id,
                        album,
                        album.name or "Untitled album",
                        True,
                    )
        except Exception:  # noqa: BLE001 - do not discard usable shared libraries
            warnings.append("Shared Albums unavailable.")
        return {"rows": rows, "notice": " ".join(warnings)}

    def list_albums(self, q):
        photos = self.api.photos
        albums = (
            photos._get_root_library().refresh_albums()
            if q.get("refresh")
            else photos.albums
        )
        updated = {"recent": photos._get_root_library().recently_added()}
        rows = [
            {
                "key": "recent",
                "name": "Recently Added",
                "smart": True,
                "fixed": True,
            }
        ]
        for album in albums:
            if isinstance(album, PhotoAlbumFolder) or album is photos.all:
                continue
            token = "album-" + hashlib.sha256(album.id.encode()).hexdigest()[:24]
            updated[token] = album
            rows.append(
                {
                    "key": token,
                    "name": album.fullname or album.name,
                    "parent": album.fullname.removesuffix(album.name).rstrip("/")
                    if album.name and album.fullname
                    else "",
                    "smart": isinstance(album, SmartPhotoAlbum),
                    "dated": album._list_type in _ASSET_DATE_LIST_TYPES,
                }
            )
        self.albums = {
            k: v for k, v in self.albums.items() if k.startswith("shared-")
        } | updated
        return {"rows": rows}

    def browse(self, key, q, op):
        total = None
        if op == "next":
            it = self.objects[key]
        else:
            album = copy(self.albums[key] if key else self.api.photos.all)
            order = q.get("order")
            if order in ("asc", "desc"):
                album._direction = (
                    DirectionEnum.ASCENDING
                    if order == "asc"
                    else DirectionEnum.DESCENDING
                )
            if q.get("start") or q.get("end"):
                start = date.fromisoformat(q["start"]) if q.get("start") else None
                end = (
                    date.fromisoformat(q["end"]) + timedelta(days=1)
                    if q.get("end")
                    else None
                )
                if album._list_type not in _ASSET_DATE_LIST_TYPES:
                    return {"error": "Date ranges are unavailable for this album."}
                it = album.photos_between(start, end)
            else:
                it = iter(album)
        rows = [self.photo(a) for a in islice(it, 48)]
        if key != "recent" and op != "next" and not (q.get("start") or q.get("end")):
            try:
                total = len(album) or None
            except Exception:  # noqa: BLE001 - counts are optional
                total = None
        more = len(rows) == 48 and total != 48
        return {
            "rows": rows,
            "total": total,
            "more": self.remember(it) if more else "",
        }

    def resources(self, key):
        photo = self.objects[key]
        return {
            "rows": [
                {
                    "key": name,
                    "name": resource.filename,
                    "size": resource.size,
                    "dimensions": f"{resource.width} × {resource.height}"
                    if resource.width and resource.height
                    else "",
                }
                for name, resource in photo.resources.items()
                if resource.url and name != "original"
            ]
        }

    def start_download(self, q):
        for token, (stamp, gen) in list(self.streams.items()):
            if monotonic() - stamp > 90:
                gen.close()
                del self.streams[token]
        if len(self.streams) >= 6:
            return {"error": "Too many downloads in progress."}
        items = [self.objects[k] for k in q["keys"]]
        token = secrets.token_hex(16)
        single = len(items) == 1
        variant = q.get("variant", "original")
        filename = self.filename(items[0]) if single else "iCloud.zip"
        if single and variant != "original":
            filename = Path(
                items[0].resources[variant].filename.replace(chr(92), "/")
            ).name
        gen = self.original(items[0], variant) if single else self.archive(items)
        self.streams[token] = (monotonic(), gen)
        return {"key": token, "name": filename}

    def read_download(self, key):
        _, gen = self.streams.pop(key)
        data = next(gen, b"")
        if data:
            self.streams[key] = (monotonic(), gen)
        return {"data": base64.b64encode(data).decode()}

    def preview(self, op, key):
        if op == "chunk":
            data = self.transfers.pop(key)
        elif op in ("thumb", "preview", "poster", "play", "full"):
            item = self.objects[key]
            if op in ("poster", "thumb") and not hasattr(item, "download"):
                return {"error": "No thumbnail"}
            if hasattr(item, "download"):
                movie = item.item_type == "movie"
                thumb = ["thumb_image", "medium_image"] if movie else ["thumb"]
                variants = {
                    "thumb": thumb,
                    "poster": thumb,
                    "preview": (["medium_image"] if movie else ["medium"]) + thumb,
                    "full": ["original"],
                    "play": ["medium", "thumb", "original"]
                    if movie
                    else ["medium_video", "thumb_video", "original_video"],
                }[op]
                version = next((v for v in variants if item.download_url(v)), None)
                if not version:
                    return {
                        "error": "Preview unavailable. Download the original instead."
                    }
                if op == "poster":
                    return {"url": item.download_url(version)}
                if (getattr(item.resources[version], "size", None) or 0) > LIMIT:
                    return {
                        "error": "Preview exceeds 64 MiB. Download the original instead."
                    }
                cache = str(item.id)
                if op == "thumb" and cache in self.thumbs:
                    data = self.thumbs[cache]
                else:
                    if op in ("play", "full"):
                        buf = BytesIO()
                        for block in self.api.photos.private_client._client.download_asset_stream(
                            item.download_url(version), chunk_size=CHUNK
                        ):
                            if buf.tell() + len(block) > LIMIT:
                                return {
                                    "error": "Preview exceeds 64 MiB. Download the original instead."
                                }
                            buf.write(block)
                        data = buf.getvalue()
                    else:
                        data = item.download(version)
                if data is None:
                    return {"error": "Media unavailable."}
                if op == "thumb" and len(data) < CHUNK:
                    self.thumbs[cache] = data
                    if len(self.thumbs) > 180:
                        self.thumbs.popitem(last=False)
            else:
                if (item.size or 0) > LIMIT:
                    return {
                        "error": "Preview exceeds 64 MiB. Download the original instead."
                    }
                with item.open(stream=True) as response:
                    response.raise_for_status()
                    data = response.raw.read(LIMIT + 1)
            if len(data) > LIMIT:
                return {"error": "Preview exceeds 64 MiB."}
            key = secrets.token_hex(12)
        else:
            return {"error": "Unknown operation."}
        part = data[:CHUNK]
        if len(data) > CHUNK:
            self.transfers[key] = memoryview(data)[CHUNK:]
            while len(self.transfers) > 4:
                self.transfers.popitem(last=False)
        return {
            "data": base64.b64encode(part).decode(),
            "chunk": len(data) > CHUNK,
            "key": key,
        }

    def photo(self, a):
        def field(k):
            return record_field_value(a.asset_record, k)

        w, h = a.dimensions
        return {
            "key": self.remember(a),
            "name": a.filename or "Photo",
            "photo": True,
            "size": a.size,
            "date": str(
                a.recorded_asset_date
                or (a.asset_date if hasattr(a, "like_count") else "")
            )[:19],
            "likes": getattr(a, "like_count", None),
            "added": str(a.recorded_added_date or "")[:19],
            "dimensions": f"{w} × {h}" if w and h else "",
            "movie": a.item_type == "movie",
            "live": a.is_live_photo,
            "orientation": field("orientation"),
            "favorite": bool(field("isFavorite")),
            "latitude": field("locationLatitude"),
            "longitude": field("locationLongitude"),
        }

    @staticmethod
    def filename(item):
        name = (
            item.filename
            if hasattr(item, "download") or isinstance(item, Attachment)
            else item.name
        )
        return (
            Path((name or "Original").replace(chr(92), "/")).name.strip(". ")
            or "Original"
        )

    def original(self, item, variant="original"):
        if isinstance(item, Attachment):
            yield from item.stream(service=self.api.notes, chunk_size=CHUNK)
        elif hasattr(item, "download"):
            url = item.download_url(variant)
            if not url:
                raise ValueError("No original")
            yield from self.api.photos.private_client._client.download_asset_stream(
                url, chunk_size=CHUNK
            )
        else:
            with item.open(stream=True) as response:
                response.raise_for_status()
                yield from response.iter_content(CHUNK)

    def archive(self, items):
        # Non-seekable ZIP output: only one block of each original lives in memory.
        buf = BytesIO()

        class Sink:
            write = buf.write

            def flush(self):
                pass

        def drain():
            data = buf.getvalue()
            buf.seek(0)
            buf.truncate()
            return data

        with ZipFile(Sink(), "w") as z:
            for n, item in enumerate(items, 1):
                with z.open(
                    f"{n:03} - {self.filename(item)}", "w", force_zip64=True
                ) as f:
                    for block in self.original(item):
                        f.write(block)
                        yield drain()
        yield drain()


if __name__ == "__main__":
    cloud = Cloud(Path(sys.argv[1]))
    for line in sys.stdin:
        try:
            result = cloud.request(json.loads(line))
        except KeyError:
            result = {
                "error": "Item no longer available. Refresh the listing and retry."
            }
        except Exception as e:  # noqa: BLE001 - return only safe exception names over IPC
            result = {
                "error": "iCloud: " + type(e).__name__ + ". Try again or reconnect."
            }
            if not cloud.api:
                result["state"] = "login"
        line = None
        print(json.dumps(result, default=str), flush=True)
