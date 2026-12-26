import ftplib
from http.client import HTTPMessage
from pathlib import Path
import ssl
import tempfile
import unittest
from unittest.mock import Mock, call, patch

import simply


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.files = {
            "index.html": b"git-note",
            "sw.js": b"// worker",
            "assets/editor.hash.js": b"// editor",
        }
        self.remote = "/test-git-note"

    @patch("simply.verify_release")
    @patch("simply.FTP_TLS")
    @patch("simply.fetch", return_value=(None, b"wrong origin"))
    @patch("simply.verify_redirect")
    def test_requires_verified_explicit_tls_and_matching_mapping(self, redirect, fetch, factory, verify):
        ftp = factory.return_value.__enter__.return_value
        with self.assertRaisesRegex(ValueError, "does not map"):
            simply.deploy(self.files, {}, self.remote, "account", "password", "TEST")
        context = factory.call_args.kwargs["context"]
        self.assertTrue(context.check_hostname)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertEqual(ftp.method_calls[:6], [
            call.connect("ftp.simply.com", 21),
            call.auth(),
            call.login("account", "password"),
            call.prot_p(),
            call.set_pasv(True),
            call.cwd(self.remote),
        ])
        self.assertEqual(ftp.storbinary.call_count, 1)
        ftp.delete.assert_called_once()
        ftp.rename.assert_not_called()

    @patch("simply.verify_release")
    @patch("simply.FTP_TLS")
    @patch("simply.fetch")
    @patch("simply.verify_redirect")
    def test_certificate_failure_stops_before_login_or_upload(self, redirect, fetch, factory, verify):
        ftp = factory.return_value.__enter__.return_value
        ftp.auth.side_effect = ssl.SSLCertVerificationError("hostname mismatch")
        with self.assertRaisesRegex(SystemExit, "Verified FTPS"):
            simply.deploy(self.files, {}, self.remote, "account", "password", "TEST")
        ftp.login.assert_not_called()
        ftp.storbinary.assert_not_called()

    @patch("simply.FTP_TLS")
    @patch("simply.fetch", return_value=(HTTPMessage(), b"placeholder"))
    @patch("simply.verify_redirect")
    def test_rejects_misconfigured_host_before_connecting(self, redirect, fetch, factory):
        policy = {"Content-Security-Policy": "expected"}
        with self.assertRaisesRegex(ValueError, "Content-Security-Policy"):
            simply.deploy(self.files, policy, self.remote, "account", "password", "TEST")
        factory.assert_not_called()

    @patch("simply.uuid4")
    @patch("simply.FTP_TLS")
    @patch("simply.publish")
    @patch("simply.verify_release")
    @patch("simply.verify_redirect")
    def test_checks_redirect_and_policy_before_and_after_upload(
        self, redirect, verify, publish, factory, uuid
    ):
        checks = Mock()
        checks.attach_mock(redirect, "redirect")
        checks.attach_mock(verify, "verify")
        checks.attach_mock(publish, "publish")
        uuid.side_effect = [Mock(hex="before"), Mock(hex="after")]
        ftp = factory.return_value.__enter__.return_value
        policy = {"Content-Security-Policy": "expected"}
        simply.deploy(self.files, policy, self.remote, "account", "password", "TEST")
        self.assertEqual(checks.mock_calls, [
            call.redirect(simply.TEST_HOST),
            call.verify(simply.TEST_HOST, policy, "before"),
            call.publish(ftp, self.files, "before", simply.TEST_HOST),
            call.redirect(simply.TEST_HOST),
            call.verify(simply.TEST_HOST, policy, "after", self.files),
        ])

    def test_targets_cannot_cross_environments(self):
        self.assertEqual(simply.target_host("PROD", "/git-note/"), "git-note.vindshoej.dk")
        self.assertEqual(simply.TEST_HOST, "test-git-note.vindshoej.dk")
        for target, path in [("TEST", "/git-note"), ("PROD", "/test-git-note"),
                             (None, "/git-note"), ("TEST", "/../test-git-note")]:
            with self.assertRaises(ValueError):
                simply.target_host(target, path)

    @patch("simply.FTP_TLS")
    @patch("simply.verify_release", side_effect=ValueError("stale build"))
    def test_prod_rechecks_test_before_opening_ftp(self, verify, factory):
        with self.assertRaisesRegex(ValueError, "stale build"):
            simply.deploy(self.files, {}, "/git-note", "account", "password", "PROD")
        self.assertEqual(verify.call_args.args[0], simply.TEST_HOST)
        self.assertEqual(verify.call_args.args[-1], self.files)
        factory.assert_not_called()

    def test_rejects_non_dedicated_paths(self):
        for remote in ("/", "/public_html", "/../git-note", "git-note", "/other"):
            with self.subTest(remote=remote), self.assertRaises(ValueError):
                simply.deploy(self.files, {}, remote, "account", "password", "TEST")

    @patch("simply.fetch", return_value=(None, b"proof"))
    def test_stages_every_file_before_publishing_index_last(self, fetch):
        ftp = Mock()
        self.set_assets_listing(ftp, "drwxr-xr-x 2 user group 4096 Jan 1 00:00 assets")
        ftp.mkd.side_effect = ftplib.error_perm("550 already exists")
        simply.publish(ftp, self.files, "proof", simply.TEST_HOST)
        operations = [entry[0] for entry in ftp.method_calls]
        self.assertLess(
            max(i for i, method in enumerate(operations) if method == "storbinary"),
            operations.index("rename"),
        )
        self.assertEqual(ftp.rename.call_args, call("index.html.git-note-proof.tmp", "index.html"))
        self.assertCountEqual([entry.args[1] for entry in ftp.rename.call_args_list], self.files)
        ftp.cwd.assert_not_called()
        ftp.delete.assert_called_once_with("git-note-deploy-proof.txt")

    @patch("simply.fetch", return_value=(None, b"proof"))
    def test_failed_stage_only_cleans_temporary_uploads(self, fetch):
        ftp = Mock()
        self.set_assets_listing(ftp, "drwxr-xr-x 2 user group 4096 Jan 1 00:00 assets")
        ftp.storbinary.side_effect = [None, None, ftplib.error_temp("426 transfer aborted")]
        with self.assertRaises(ftplib.error_temp):
            simply.publish(ftp, self.files, "proof", simply.TEST_HOST)
        ftp.rename.assert_not_called()
        self.assertEqual(ftp.delete.call_args_list, [
            call("git-note-deploy-proof.txt"),
            call("assets/editor.hash.js.git-note-proof.tmp"),
            call("sw.js.git-note-proof.tmp"),
        ])

    def set_assets_listing(self, ftp, entry):
        ftp.mlsd.return_value = [("assets", {"type": "dir"})]
        ftp.retrlines.side_effect = lambda command, append: append(entry)

    @patch("simply.fetch", return_value=(None, b"proof"))
    def test_rejects_linked_or_unverifiable_assets_before_staging(self, fetch):
        for entry in ("lrwxrwxrwx 1 user group 10 Jan 1 00:00 assets -> /elsewhere", ""):
            with self.subTest(entry=entry):
                ftp = Mock()
                ftp.mkd.side_effect = ftplib.error_perm("550 already exists")
                self.set_assets_listing(ftp, entry)
                with self.assertRaisesRegex(ValueError, "real directory"):
                    simply.publish(ftp, self.files, "proof", simply.TEST_HOST)
                self.assertEqual(ftp.storbinary.call_count, 1)
                self.assertEqual(ftp.storbinary.call_args.args[0], "STOR git-note-deploy-proof.txt")
                ftp.rename.assert_not_called()

    @patch("simply.request")
    def test_every_http_entry_point_must_redirect_to_its_https_url(self, request):
        def redirect(connection, path):
            return 301, {"Location": "https://" + simply.TEST_HOST + path}, b""

        request.side_effect = redirect
        simply.verify_redirect(simply.TEST_HOST)
        self.assertEqual([entry.args[1] for entry in request.call_args_list], [
            "/", "/index.html", "/sw.js",
        ])

        for response in ((200, {}, b""), (301, {"Location": "https://" + simply.TEST_HOST + "/"}, b"")):
            with self.subTest(response=response):
                request.side_effect = [redirect(None, "/"), redirect(None, "/index.html"), response]
                with self.assertRaisesRegex(ValueError, "HTTP /sw.js"):
                    simply.verify_redirect(simply.TEST_HOST)

    def release_response(self, url, policy):
        headers = HTTPMessage()
        for key, value in policy.items():
            headers[key] = value
        path = url.split("?", 1)[0]
        content_type = {
            ".js": "application/javascript",
            ".css": "text/css",
        }.get(Path(path).suffix, "text/html")
        headers["Content-Type"] = f"{content_type}; charset=utf-8"
        return headers, self.files[path.lstrip("/") or "index.html"]

    @patch("simply.fetch")
    def test_verifies_canonical_and_cache_busted_documents_and_service_worker(self, fetch):
        policy = dict.fromkeys(simply.HEADER_NAMES, "expected")
        fetch.side_effect = lambda host, url: self.release_response(url, policy)
        simply.verify_release(simply.TEST_HOST, policy, "proof", self.files)
        self.assertEqual(fetch.call_args_list, [
            call(simply.TEST_HOST, "/"), call(simply.TEST_HOST, "/?git-note-deploy=proof"),
            call(simply.TEST_HOST, "/index.html"), call(simply.TEST_HOST, "/index.html?git-note-deploy=proof"),
            call(simply.TEST_HOST, "/sw.js"), call(simply.TEST_HOST, "/sw.js?git-note-deploy=proof"),
            call(simply.TEST_HOST, "/assets/editor.hash.js"), call(simply.TEST_HOST, "/assets/editor.hash.js?git-note-deploy=proof"),
        ])

        def stale_asset(host, url):
            headers, body = self.release_response(url, policy)
            if url.startswith("/assets/"):
                body = b"stale asset"
            return headers, body

        fetch.side_effect = stale_asset
        with self.assertRaisesRegex(ValueError, "checked build at /assets/editor"):
            simply.verify_release(simply.TEST_HOST, policy, "proof", self.files)

    @patch("simply.fetch")
    def test_rejects_canonical_worker_with_wrong_mime_type_or_missing_policy(self, fetch):
        policy = dict.fromkeys(simply.HEADER_NAMES, "expected")

        for key, error in (
            ("Content-Type", "Content-Type.*javascript"),
            ("Content-Security-Policy", "Content-Security-Policy"),
        ):
            def respond(host, url):
                headers, body = self.release_response(url, policy)
                if url == "/sw.js":
                    del headers[key]
                return headers, body

            with self.subTest(key=key):
                fetch.side_effect = respond
                for files in (None, self.files):
                    with self.assertRaisesRegex(ValueError, error):
                        simply.verify_release(simply.TEST_HOST, policy, "proof", files)

    @patch("simply.fetch")
    def test_rejects_wrong_mime_type_even_when_bytes_match(self, fetch):
        self.files["assets/editor.hash.css"] = b"body {}"
        policy = dict.fromkeys(simply.HEADER_NAMES, "expected")
        fetch.side_effect = lambda host, url: self.release_response(url, policy)
        simply.verify_release(simply.TEST_HOST, policy, "proof", self.files)

        for path, content_type, builds in (
            ("/", "text/plain", (None, self.files)),
            ("/index.html", "application/octet-stream", (None, self.files)),
            ("/assets/editor.hash.js", "application/octet-stream", (self.files,)),
            ("/assets/editor.hash.css", "text/plain", (self.files,)),
        ):
            for url in (path, f"{path}?git-note-deploy=proof"):
                def respond(host, request_url):
                    headers, body = self.release_response(request_url, policy)
                    if request_url == url:
                        headers.replace_header("Content-Type", content_type)
                    return headers, body

                fetch.side_effect = respond
                for files in builds:
                    with self.subTest(url=url, published=files is not None):
                        with self.assertRaisesRegex(ValueError, "Expected Content-Type"):
                            simply.verify_release(simply.TEST_HOST, policy, "proof", files)

    def test_artifact_requires_apache_policy_and_rejects_unexpected_files(self):
        with tempfile.TemporaryDirectory() as folder:
            dist = Path(folder)
            (dist / "assets").mkdir()
            (dist / "assets/index.hash.js").write_text("app")
            for name in simply.ROOT_FILES:
                (dist / name).write_text("build")
            policy = dict.fromkeys(sorted(simply.HEADER_NAMES), "expected")
            (dist / "_headers").write_text(
                "/*\n" + "".join(f"  {key}: {value}\n" for key, value in policy.items())
            )
            apache = dist / simply.APACHE_CONFIG
            header_block = "".join(
                f'Header always set {key} "{value}"\n' for key, value in policy.items()
            )
            apache.write_text(header_block)
            with self.assertRaisesRegex(ValueError, "Apache configuration differs"):
                simply.read_build(dist)
            apache.write_text(
                'DirectoryIndex index.html\n<Files "sw.js">\n'
                "  ForceType text/javascript\n</Files>\n" + header_block
            )
            files, headers = simply.read_build(dist)
            self.assertEqual(files.keys(), simply.ROOT_FILES | {"assets/index.hash.js"})
            self.assertEqual(headers, policy)
            (dist / ".htaccess").write_text("unexpected")
            with self.assertRaisesRegex(ValueError, "Unexpected path"):
                simply.read_build(dist)
