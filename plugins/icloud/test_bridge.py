"""Offline checks against the installed pyicloud version; no Apple credentials required."""

import base64
import tempfile
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace as NS
from zipfile import ZipFile

from pyicloud.exceptions import PyiCloudFailedLoginException
from pyicloud.services.account import AccountStorage
from pyicloud.services.calendar import CalendarService
from pyicloud.services.notes.models.dto import NoteSummary
from pyicloud.services.reminders.exceptions import RemindersZoneNotFoundError

from bridge import CHUNK, TEXT_LIMIT, Cloud


class Mock:
    requires_2fa = True
    requires_2sa = False
    security_key_names = None
    _apple_id = "test@example.invalid"

    def request_2fa_code(self):
        return True

    def validate_2fa_code(self, value):
        self.requires_2fa = value != "123456"
        return not self.requires_2fa


def check_drive_and_storage(c, mock):
    file = NS(type="file", name="abc", size=0, date_modified=None)
    mock.drive = NS(
        root=NS(get_children=lambda force: [file]),
        trash=NS(get_children=lambda: [file]),
    )
    assert c.request({"op": "drive"})["rows"][0]["key"]

    # Don't fetch the entire file or send base64 chunks for a large text preview.
    class Response:
        def __enter__(self):
            return NS(raise_for_status=lambda: None, raw=self)

        def __exit__(self, *args):
            pass

        def read(self, size):
            assert size == TEXT_LIMIT + 1
            return b"x" * size

    log = NS(name="large.LOG", size=100_000_000, open=lambda stream: Response())
    preview = c.request({"op": "preview", "key": c.remember(log)})
    assert len(preview["text"]) == TEXT_LIMIT and preview["notice"] and not c.transfers
    # Deleted items must not receive download handles.
    assert c.request({"op": "trash"})["entries"] == [
        {"name": "abc", "size": 0, "detail": ""}
    ]
    mock.account = NS(
        storage=AccountStorage(
            {
                "storageUsageInfo": {
                    "totalStorageInBytes": 100,
                    "usedStorageInBytes": 60,
                },
                "storageUsageByMedia": [
                    {"mediaKey": "photos", "displayLabel": "Photos", "usageInBytes": 45}
                ],
            }
        )
    )
    assert c.request({"op": "storage"}) == {
        "capacity": 100,
        "used": 60,
        "entries": [{"name": "Photos", "size": 45}],
    }


def check_calendar(c, mock):
    # Exercise pyicloud's date range and actual Apple array conversion without the network.
    def events(url, params):
        assert (params["startDate"], params["endDate"]) == ("2028-02-01", "2028-02-29")
        event = {
            "title": "Leap day",
            "pGuid": "test",
            "tz": "Europe/Oslo",
            "startDate": [20280229, 2028, 2, 29, 8, 15, 495],
            "endDate": [20280229, 2028, 2, 29, 9, 30, 870],
        }
        return NS(json=lambda: {"Event": [event]})

    session = NS(get=events, service=NS(data={"dsInfo": {"dsid": "mock"}}))
    mock.calendar = CalendarService("https://example.invalid", session, {})
    agenda = c.request({"op": "calendar", "key": "2028-02"})
    assert agenda["entries"] == [
        {
            "day": "2028-02-29",
            "name": "Leap day",
            "detail": "08:15 – 09:30 · Europe/Oslo",
        }
    ]


def check_notes(c, mock):
    summary = NoteSummary(
        id="private",
        title="First note",
        snippet="Preview",
        modified_at=None,
        folder_id=None,
        folder_name=None,
        is_deleted=False,
        is_locked=False,
    )

    def recents(*, limit):
        assert limit == 50
        return [
            summary,
            summary.model_copy(update={"is_locked": True}),
            summary.model_copy(update={"is_deleted": True}),
        ]

    mock.notes = NS(recents=recents)
    first_note, locked = c.request({"op": "folder"})["entries"]
    assert locked["key"] is None and "Preview" not in str(locked)
    assert first_note["key"] != summary.id
    mock.notes.get = lambda note_id, with_attachments: NS(
        is_locked=False,
        is_deleted=False,
        text="Full note",
        attachments=[],
        modified_at=None,
    )
    assert c.request({"op": "note", "key": first_note["key"]})["text"] == "Full note"


def check_service_failures(c, mock):
    # Service-specific failures must not evict a working Photos/Drive session.
    def missing_lists():
        raise RemindersZoneNotFoundError("private response")

    class Denied:
        @property
        def devices(self):
            raise PyiCloudFailedLoginException("private response")

    mock.reminders = NS(lists=missing_lists)
    mock.account = Denied()
    for op in ("reminders", "devices"):
        failure = c.request({"op": op})
        assert failure.get("error") and "private response" not in failure["error"]
        assert (
            "state" not in failure and c.request({"op": "status"})["state"] == "ready"
        )


def check_find_my(c, mock):
    class Reports:
        def __init__(self):
            self.devices = {
                "a": NS(status=lambda fields: {"name": "Phone", "batteryLevel": 0.5})
            }

        def refresh(self, *, locate):
            assert locate is False

    mock.devices = Reports()
    reports = c.request({"op": "find", "refresh": True})
    assert "50%" in reports["entries"][0]["detail"]


def check_photos_and_downloads(c, mock):
    photo = NS(
        id=1,
        filename="sample",
        recorded_asset_date=None,
        recorded_added_date=None,
        asset_record={"fields": {"isFavorite": {"value": 1}}},
        item_type="image",
        is_live_photo=False,
        resources={"original": NS(size=CHUNK + 1), "thumb": NS(size=1)},
        dimensions=(1, 2),
        size=CHUNK + 1,
        download_url=lambda v: v in ("original", "thumb"),
        download=lambda v: b"t" if v == "thumb" else b"x" * (CHUNK + 1),
    )
    mock.photos = NS(all=[photo] * 49)
    mock.photos.albums = []
    mock.photos._get_root_library = lambda: NS(recently_added=lambda: [photo])
    mock.photos.libraries = {}
    assert c.request({"op": "albums"})["rows"][0]["key"] == "recent"
    assert len(c.request({"op": "browse", "key": "recent"})["rows"]) == 1
    assert not c.request({"op": "shared"})["rows"]
    result = c.request({"op": "browse"})
    assert (
        len(result["rows"]) == 48
        and result["total"] == 49
        and result["rows"][0]["favorite"]
    )
    assert len(c.request({"op": "next", "key": result["more"]})["rows"]) == 1
    k = result["rows"][0]["key"]
    mock.photos.private_client = NS(
        _client=NS(
            download_asset_stream=lambda url, chunk_size: iter([b"x" * (CHUNK + 1)])
        )
    )
    first = c.request({"op": "full", "key": k})
    assert first["chunk"]
    assert base64.b64decode(c.request({"op": "thumb", "key": k})["data"]) == b"t"
    assert (
        base64.b64decode(c.request({"op": "chunk", "key": first["key"]})["data"])
        == b"x"
    )

    mock.photos.private_client = NS(
        _client=NS(download_asset_stream=lambda url, chunk_size: iter([b"abc", b"123"]))
    )

    def stream(keys):
        t = c.request({"op": "stream", "keys": keys})
        out = bytearray()
        while True:
            data = c.request({"op": "pull", "key": t["key"]})["data"]
            if not data:
                return bytes(out)
            out.extend(base64.b64decode(data))

    assert stream([k]) == b"abc123"
    with ZipFile(BytesIO(stream([k, k]))) as z:
        assert (
            len(z.namelist()) == 2
            and z.read(z.namelist()[1]) == b"abc123"
            and not z.testzip()
        )


with tempfile.TemporaryDirectory() as folder:
    root = Path(folder) / "example"
    c = Cloud(root)
    mock = Mock()
    c.client = lambda *a: mock
    assert c.request({"op": "status"})["state"] == "login"
    assert (
        c.request({"op": "login", "email": mock._apple_id, "secret": "fake"})["state"]
        == "code"
    )
    assert c.request({"op": "verify", "secret": "123456"})["state"] == "ready"
    assert mock._password_raw is None
    check_drive_and_storage(c, mock)
    check_calendar(c, mock)
    check_notes(c, mock)
    check_service_failures(c, mock)
    check_find_my(c, mock)
    check_photos_and_downloads(c, mock)
    c = Cloud(root)
    api = c.client(mock._apple_id)
    api._validate_token = lambda: {"hsaTrustedBrowser": True, "webservices": {}}
    api.session.data["session_token"] = "mock"
    c.client = lambda *args: api
    assert c.request({"op": "status"})["state"] == "ready"
    assert c.request({"op": "disconnect"})["state"] == "login" and not root.exists()
    print("Mock session, services, Drive, Photos, downloads and disconnect OK")
