"""Publish a checked git-note web artifact to its dedicated Simply.com origin."""

import argparse
from contextlib import suppress
from ftplib import FTP_TLS, all_errors, error_perm
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from io import BytesIO
import os
from pathlib import Path
import re
import ssl
from urllib.parse import urljoin
from uuid import uuid4

FOLDERS = {"TEST": "test-git-note", "PROD": "git-note"}


def target_host(target, remote):
    folder = FOLDERS.get(target)
    if not folder or remote not in ("/" + folder, "/" + folder + "/"):
        raise ValueError("Check GIT_NOTE_TARGET and the dedicated SIMPLY_REMOTE_DIR.")
    return f"{folder}.vindshoej.dk"


TEST_HOST = target_host("TEST", "/test-git-note")
HEADER_NAMES = {
    "Content-Security-Policy",
    "X-Frame-Options",
    "X-Content-Type-Options",
    "Referrer-Policy",
    "Permissions-Policy",
    "Strict-Transport-Security",
}
ROOT_FILES = {"index.html", "sw.js", "icon.svg", "manifest.webmanifest"}
APACHE_CONFIG = "apache-headers.conf"
SAFE_NAME = r"[A-Za-z0-9_][A-Za-z0-9_.-]*"
ENTRY_POINTS = {"/": "index.html", "/index.html": "index.html", "/sw.js": "sw.js"}
MIME_TYPES = {
    ".html": ("text/html",),
    ".js": ("text/javascript", "application/javascript"),
    ".css": ("text/css",),
}


def read_build(dist):
    required = ROOT_FILES | {"_headers", APACHE_CONFIG}
    if dist.is_symlink() or not all((dist / name).is_file() for name in required):
        raise ValueError("Production artifact is missing required files.")

    files = {}
    for item in dist.rglob("*"):
        path = item.relative_to(dist).as_posix()
        if item.is_symlink():
            raise ValueError("Unexpected symlink in production artifact.")
        if path == "assets" and item.is_dir():
            continue
        if not item.is_file() or (
            path not in required and not re.fullmatch(rf"assets/{SAFE_NAME}", path)
        ):
            raise ValueError("Unexpected path in production artifact.")
        files[path] = item.read_bytes()
    if not any(path.startswith("assets/") for path in files):
        raise ValueError("Production artifact is missing bundled assets.")

    pattern, *lines = files.pop("_headers").decode().splitlines()
    headers = dict(line.strip().split(": ", 1) for line in lines)
    if pattern != "/*" or headers.keys() != HEADER_NAMES or len(lines) != len(headers):
        raise ValueError("Unexpected production header policy.")
    apache_config = files.pop(APACHE_CONFIG).decode().splitlines()
    expected_config = [
        "DirectoryIndex index.html",
        '<Files "sw.js">',
        "  ForceType text/javascript",
        "</Files>",
        *(f'Header always set {name} "{value}"' for name, value in headers.items()),
    ]
    if apache_config != expected_config:
        raise ValueError("Apache configuration differs from the expected production policy.")
    return files, headers


def request(connection, path):
    try:
        # http.client does not follow redirects.
        connection.request("GET", path, headers={"Cache-Control": "no-cache"})
        response = connection.getresponse()
        return response.status, response.headers, response.read()
    finally:
        connection.close()


def verify_redirect(host):
    for path in ENTRY_POINTS:
        status, headers, _ = request(HTTPConnection(host, timeout=30), path)
        destination = urljoin(f"http://{host}{path}", headers.get("Location", ""))
        if status not in (301, 302, 307, 308) or destination != f"https://{host}{path}":
            raise ValueError(f"HTTP {path} must redirect to https://{host}{path}.")


def fetch(host, path):
    status, headers, body = request(HTTPSConnection(host, timeout=30), path)
    if status != 200:
        raise ValueError("Expected HTTP 200 from the git-note HTTPS origin.")
    return headers, body


def verify_content_type(headers, url, allowed):
    if len(headers.get_all("Content-Type", [])) != 1 or headers.get_content_type() not in allowed:
        raise ValueError(f"Expected Content-Type {' or '.join(allowed)} at {url}.")


def verify_release(host, policy, nonce, files=None):
    for path, name in ENTRY_POINTS.items():
        for url in (path, f"{path}?git-note-deploy={nonce}"):
            headers, body = fetch(host, url)
            for key, value in policy.items():
                if headers.get_all(key) != [value]:
                    raise ValueError(f"Unexpected {key} on {url}.")
            verify_content_type(headers, url, MIME_TYPES[Path(name).suffix])
            if files is not None and body != files[name]:
                raise ValueError(f"HTTPS body differs from the checked build at {url}.")

    if files is not None:
        for name in sorted(files.keys() - {"index.html", "sw.js"}):
            allowed = MIME_TYPES.get(Path(name).suffix)
            urls = [f"/{name}?git-note-deploy={nonce}"]
            if allowed:
                urls.insert(0, f"/{name}")
            for url in urls:
                headers, body = fetch(host, url)
                if allowed:
                    verify_content_type(headers, url, allowed)
                if body != files[name]:
                    raise ValueError(f"HTTPS body differs from the checked build at {url}.")


def verify_assets_directory(ftp):
    with suppress(error_perm):
        ftp.mkd("assets")

    # Inspect the directory entry from its parent without following it via CWD.
    types = [facts.get("type") for name, facts in ftp.mlsd(facts=["type"]) if name == "assets"]
    listing = []
    ftp.retrlines("LIST", listing.append)
    entries = []
    for line in listing:
        fields = line.split(maxsplit=8)
        if len(fields) == 9 and (fields[8] == "assets" or fields[8].startswith("assets -> ")):
            entries.append(fields)
    if types != ["dir"] or len(entries) != 1 or not (
        re.fullmatch(r"d[rwxstST-]{9}[+@.]?", entries[0][0]) and entries[0][8] == "assets"
    ):
        raise ValueError("FTPS must report assets as a real directory in the git-note root.")


def publish(ftp, files, nonce, host):
    probe = f"git-note-deploy-{nonce}.txt"
    proof = nonce.encode()
    try:
        ftp.storbinary(f"STOR {probe}", BytesIO(proof))
        _, body = fetch(host, f"/{probe}")
        if body != proof:
            raise ValueError("The FTPS directory does not map to the git-note HTTPS root.")
    except (ValueError, HTTPException, *all_errors):
        # On failure, try to remove the unique probe without masking the error.
        with suppress(*all_errors):
            ftp.delete(probe)
        raise
    ftp.delete(probe)

    verify_assets_directory(ftp)

    staged = {}
    # Leave existing hashed assets in place for open and offline clients.
    order = sorted(files, key=lambda path: (path == "index.html", "/" not in path, path))
    try:
        for path in order:
            temporary = f"{path}.git-note-{nonce}.tmp"
            staged[path] = temporary
            ftp.storbinary(f"STOR {temporary}", BytesIO(files[path]))
        for path in order:
            ftp.rename(staged[path], path)
            del staged[path]
    finally:
        for temporary in staged.values():
            with suppress(*all_errors):
                ftp.delete(temporary)


def deploy(files, policy, remote, username, password, target):
    host = target_host(target, remote)
    if not all(
        value and "\r" not in value and "\n" not in value
        for value in (username, password)
    ):
        raise ValueError("Configure the environment FTP credentials.")

    if target == "PROD":
        print("Verifying that TEST still serves every file in this artifact.", flush=True)
        verify_release(TEST_HOST, policy, uuid4().hex, files)

    print("Checking redirects and security headers.", flush=True)
    verify_redirect(host)
    nonce = uuid4().hex
    verify_release(host, policy, nonce)
    try:
        with FTP_TLS(context=ssl.create_default_context(), timeout=30) as ftp:
            ftp.connect("ftp.simply.com", 21)
            ftp.auth()
            print("Authenticating over FTPS.", flush=True)
            ftp.login(username, password)
            ftp.prot_p()
            ftp.set_pasv(True)
            ftp.cwd(remote.rstrip("/"))
            print("Checking the folder mapping and uploading files.", flush=True)
            publish(ftp, files, nonce, host)
    except all_errors:
        # Provider errors can contain account details.
        raise SystemExit("Verified FTPS connection or transfer failed.") from None
    verify_redirect(host)
    verify_release(host, policy, uuid4().hex, files)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate the local artifact only.")
    args = parser.parse_args()
    try:
        files, policy = read_build(Path("dist"))
        if not args.check:
            deploy(
                files,
                policy,
                os.environ.get("SIMPLY_REMOTE_DIR", ""),
                os.environ.get("SIMPLY_FTP_USERNAME", ""),
                os.environ.get("SIMPLY_FTP_PASSWORD", ""),
                os.environ.get("GIT_NOTE_TARGET"),
            )
    except (HTTPException, OSError):
        raise SystemExit("Local artifact read or public HTTPS verification failed.") from None
    except ValueError as error:
        raise SystemExit(str(error)) from None
    print("Production artifact validated." if args.check else "git-note HTTPS release verified.")


if __name__ == "__main__":
    main()
