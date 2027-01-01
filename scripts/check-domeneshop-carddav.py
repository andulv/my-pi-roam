#!/usr/bin/env python3
"""Private, interactive interoperability check. No Pi, dependencies or saved credentials.

Run in your own terminal: python3 scripts/check-domeneshop-carddav.py
Enter at the book prompt exits without writes. A selected book gets one temporary
contact; all writes are limited to that new random href and require preconditions.
"""

import base64
import getpass
import http.client
import re
import sys
import uuid
import warnings
import xml.etree.ElementTree as ET
from urllib.parse import unquote, urljoin, urlsplit
from xml.sax.saxutils import escape

HOST = "carddav.domeneshop.no"
NS = {"d": "DAV:", "c": "urn:ietf:params:xml:ns:carddav", "cs": "http://calendarserver.org/ns/"}
XMLNS = " ".join(f'xmlns:{k}="{v}"' for k, v in NS.items())
LIMIT = 2 * 1024 * 1024


class Stop(Exception):
    pass


def path(href, base="/"):
    if not href or re.search(r"[\x00-\x20\\?#]", href):
        raise Stop("Missing or unsafe DAV path.")
    url = urlsplit(urljoin(f"https://{HOST}{base}", href))
    if url.scheme != "https" or url.netloc.lower() not in (HOST, HOST + ":443"):
        raise Stop("Server requested another host. No credentials forwarded.")
    if (
        not url.path.startswith("/")
        or "//" in url.path
        or any(
            unquote(p) in (".", "..") or re.search(r"[/\\%\x00-\x1f]", unquote(p))
            for p in url.path.split("/")
        )
    ):
        raise Stop("Unsafe DAV path.")
    return url.path


def client(username, password):
    if not username or not password or ":" in username:
        raise Stop("A mailbox username and password are required.")
    auth = "Basic " + base64.b64encode(f"{username}:{password}".encode()).decode("ascii")

    def request(method, target, body=None, **headers):
        # Fixed TLS origin. No redirects, retries, cookies, debugging or proxy environment.
        conn = http.client.HTTPSConnection(HOST, timeout=15)
        try:
            conn.request(
                method,
                path(target),
                None if body is None else body.encode(),
                {"Authorization": auth, **headers},
            )
            response = conn.getresponse()
            if response.status == 401:
                raise Stop("Authentication rejected (401). Stopped without retrying.")
            if 300 <= response.status < 400:
                raise Stop("Server redirected the request. No redirect followed.")
            data = response.read(LIMIT + 1)
            if len(data) > LIMIT:
                raise Stop("Response too large.")
            return response.status, response.getheader("ETag"), data
        finally:
            conn.close()

    return request


def properties(request, target, fields, depth="0", member=None):
    props = "".join(f"<{f}/>" for f in fields.split())
    action = "c:addressbook-multiget" if member else "d:propfind"
    extra = f"<d:href>{escape(member)}</d:href>" if member else ""
    xml = f"<{action} {XMLNS}><d:prop>{props}</d:prop>{extra}</{action}>"
    code, _, data = request(
        "REPORT" if member else "PROPFIND",
        target,
        xml,
        **{"Content-Type": "application/xml; charset=utf-8", "Depth": depth},
    )
    if code != 207:
        raise Stop(f"{action}: HTTP {code}, expected 207.")
    root = multistatus(data)
    rows = {}
    for item in root.findall("d:response", NS):
        href = path(item.findtext("d:href", namespaces=NS), target)
        props = rows[href] = ET.Element("props")
        for stat in item.findall("d:propstat", NS):
            if " 200 " in stat.findtext("d:status", "", NS):
                props.extend(stat.findall("d:prop/*", NS))
    return rows


def multistatus(data):
    text = data.decode("utf-8")
    if "<!DOCTYPE" in text or "<!ENTITY" in text or "\0" in text:
        raise Stop("Unexpected XML declaration.")
    root = ET.fromstring(text)
    if root.tag != "{DAV:}multistatus":
        raise Stop("Expected DAV multistatus.")
    return root


def check_delta(request, book, token, target, etag):
    # Request only resource identifiers and ETags since discovery; never ask for other cards.
    xml = (
        f'<d:sync-collection xmlns:d="DAV:"><d:sync-token>{escape(token)}</d:sync-token>'
        "<d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>"
    )
    code, _, data = request("REPORT", book, xml, **{"Content-Type": "application/xml", "Depth": "0"})
    if code == 207:
        root = multistatus(data)
        cursor = root.findtext("d:sync-token", "", NS)
        for row in root.findall("d:response", NS):
            if path(row.findtext("d:href", namespaces=NS), book) != target:
                continue
            matches = (
                " 404 " in row.findtext("d:status", "", NS)
                if etag is None
                else row.findtext(".//d:getetag", "", NS) == etag
            )
            if cursor and cursor != token and matches:
                print("Incremental sync:", "delete OK" if etag is None else "edit OK")
                return cursor
    print(f"Incremental sync not verified (HTTP {code}).")
    return None


def discover(request):
    target = "/"
    for field in ("d:current-user-principal", "c:addressbook-home-set"):
        rows = properties(request, target, field)
        if len(rows) != 1:
            raise Stop("Expected one DAV discovery result.")
        target = path(next(iter(rows.values())).findtext(field + "/d:href", namespaces=NS), target)
    fields = (
        "d:displayname d:resourcetype d:supported-report-set d:sync-token cs:getctag c:supported-address-data"
    )
    books = []
    for href, props in properties(request, target, fields, "1").items():
        if props.find("d:resourcetype/c:addressbook", NS) is None:
            continue
        books.append((href.rstrip("/") + "/", props.findtext("d:sync-token", "", NS)))
        name = props.findtext("d:displayname", "", NS)
        label = "".join(ch for ch in name if ch.isprintable())[:64] or "(unnamed)"
        features = [
            p
            for p in (
                "d:sync-token",
                "cs:getctag",
                "d:sync-collection",
                "c:addressbook-multiget",
                "c:addressbook-query",
            )
            if props.find(".//" + p, NS) is not None
        ]
        versions = [v.get("version") for v in props.findall("c:supported-address-data/*", NS)]
        features.extend("vCard " + v for v in sorted(set(versions) - {None}) if v in ("3.0", "4.0"))
        print(f"{len(books)}. {label} — advertised: {', '.join(features) or 'not specified'}")
    return books


def exercise(request, selection, pause):
    book, token = selection
    cursor = None
    uid = str(uuid.uuid4())
    marker = "Pi CardDAV Test " + uid[:8]
    target = path(book + uid + ".vcf")
    print("Temporary contact:", marker)

    def card(note):
        return "\r\n".join(
            [
                "BEGIN:VCARD",
                "VERSION:3.0",
                "UID:" + uid,
                "FN:" + marker,
                f"N:Test {uid[:8]};Pi CardDAV;;;",
                f"EMAIL:{uid}@example.invalid",
                "NOTE:" + note,
                "END:VCARD",
                "",
            ]
        )

    def put(note, **condition):
        return request(
            "PUT", target, card(note), **{"Content-Type": "text/vcard; charset=utf-8", **condition}
        )[0]

    def current():
        code, etag, data = request("GET", target)
        if code == 404:
            return None, []
        if code != 200 or not re.fullmatch(r'"[^"\r\n]+"', etag or ""):
            raise Stop(f"No usable strong ETag on GET (HTTP {code}).")
        lines = data.decode("utf-8").splitlines()
        if lines.count("BEGIN:VCARD") != 1 or "UID:" + uid not in lines or "FN:" + marker not in lines:
            raise Stop("Test contact identity did not match.")
        return etag, lines

    # Never follow a Location or derive a write target from an existing person's card.
    code, _, _ = request("HEAD", target)
    if code != 404:
        raise Stop(f"Expected an unused test URL (HTTP {code}). No writes attempted.")
    expected = None
    created = False
    try:
        code = put("Created", **{"If-None-Match": "*"})
        if code != 201:
            raise Stop(f"Create returned HTTP {code}, expected 201. Check the temporary name in webmail.")
        created = True
        expected, _ = current()
        if not expected:
            raise Stop("New test card was not available.")
        print("Create and read: OK")
        rows = properties(request, book, "d:getetag c:address-data", "1", target)
        row = rows.get(target)
        if (
            row is None
            or row.findtext("d:getetag", "", NS) != expected
            or "UID:" + uid not in row.findtext("c:address-data", "", NS).splitlines()
        ):
            raise Stop("Multiget did not return the expected card and ETag.")
        print("Multiget: OK")
        old = expected
        code = put("Edited ÆØÅ", **{"If-Match": old})
        if code not in (200, 204):
            raise Stop(f"Edit returned HTTP {code}.")
        expected, lines = current()
        if not expected or expected == old or "NOTE:Edited ÆØÅ" not in lines:
            raise Stop("Edit or ETag change not confirmed.")
        print("Conditional edit and Norwegian text: OK")
        code = put("Edited ÆØÅ", **{"If-Match": old})
        if code != 412:
            raise Stop(f"Stale edit returned HTTP {code}, expected 412.")
        print("Stale edit rejected: OK (412)")
        if token:
            cursor = check_delta(request, book, token, target, expected)
        pause("Refresh webmail Contacts and look for the temporary name. Press Enter to remove it. ")
    finally:
        if created:
            clean = False
            try:
                tag, _ = current()
                if tag is None:
                    clean = True
                elif tag == expected:
                    code, _, _ = request("DELETE", target, **{"If-Match": tag})
                    clean = code in (200, 204) and request("GET", target)[0] == 404
            finally:
                if not clean:
                    print("Cleanup NOT confirmed. Check webmail for:", marker)
            if not clean:
                raise Stop("Changed or unconfirmed test card; no forced delete.")
            print("Temporary contact absent: verified.")
            if cursor:
                check_delta(request, book, cursor, target, None)


def main():
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise Stop("Use a private interactive terminal.")
    warnings.simplefilter("error", getpass.GetPassWarning)
    print("Domeneshop CardDAV · discovery only until you explicitly select a book for testing.")
    request = client(getpass.getpass("IMAP username (hidden): "), getpass.getpass("Mail password (hidden): "))
    books = discover(request)
    if not books:
        raise Stop("No CardDAV address books discovered.")
    choice = input(
        "Enter to finish read-only, or type a book number to create, edit and delete one test contact: "
    ).strip()
    if choice:
        if choice not in {str(i + 1) for i in range(len(books))}:
            raise Stop("No valid book selected.")
        exercise(request, books[int(choice) - 1], input)


if __name__ == "__main__":
    try:
        main()
    except Stop as exc:
        sys.exit(str(exc))
    except (KeyboardInterrupt, EOFError):
        sys.exit("Canceled. If a temporary name was printed without verified cleanup, check it in webmail.")
    except Exception:  # noqa: BLE001 - never print a server error, URL or credential
        sys.exit("Check failed. No response details logged. Check webmail if a temporary name was printed.")
