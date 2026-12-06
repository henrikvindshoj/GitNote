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
            "index.html": b"GitNote",
            "sw.js": b"// worker",
            "assets/editor.hash.js": b"// editor",
        }
        self.remote = "/sites/git-note"

    @patch("simply.verify_release")
    @patch("simply.FTP_TLS")
    @patch("simply.fetch", return_value=(None, b"wrong origin"))
    @patch("simply.verify_redirect")
    def test_requires_verified_explicit_tls_and_matching_mapping(self, redirect, fetch, factory, verify):
        ftp = factory.return_value.__enter__.return_value
        with self.assertRaisesRegex(ValueError, "does not map"):
            simply.deploy(self.files, {}, self.remote, "account", "password")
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
            simply.deploy(self.files, {}, self.remote, "account", "password")
        ftp.login.assert_not_called()
        ftp.storbinary.assert_not_called()

    @patch("simply.FTP_TLS")
    @patch("simply.fetch", return_value=(HTTPMessage(), b"placeholder"))
    @patch("simply.verify_redirect")
    def test_rejects_misconfigured_host_before_connecting(self, redirect, fetch, factory):
        policy = {"Content-Security-Policy": "expected"}
        with self.assertRaisesRegex(ValueError, "Content-Security-Policy"):
            simply.deploy(self.files, policy, self.remote, "account", "password")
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
        simply.deploy(self.files, policy, self.remote, "account", "password")
        self.assertEqual(checks.mock_calls, [
            call.redirect(),
            call.verify(policy, "before"),
            call.publish(ftp, self.files, self.remote, "before"),
            call.redirect(),
            call.verify(policy, "after", self.files),
        ])

    def test_rejects_non_dedicated_paths(self):
        for remote in ("/", "/public_html", "/../git-note", "git-note", "/other"):
            with self.subTest(remote=remote), self.assertRaises(ValueError):
                simply.deploy(self.files, {}, remote, "account", "password")

    @patch("simply.fetch", return_value=(None, b"proof"))
    def test_stages_every_file_before_publishing_index_last(self, fetch):
        with patch("simply.FTP_TLS") as factory:
            ftp = factory.return_value
            ftp.mkd.side_effect = ftplib.error_perm("550 already exists")
            simply.publish(ftp, self.files, self.remote, "proof")
        operations = [entry[0] for entry in ftp.method_calls]
        self.assertLess(
            max(i for i, method in enumerate(operations) if method == "storbinary"),
            operations.index("rename"),
        )
        self.assertEqual(ftp.rename.call_args, call("index.html.gitnote-proof.tmp", "index.html"))
        self.assertCountEqual([entry.args[1] for entry in ftp.rename.call_args_list], self.files)
        self.assertEqual(ftp.cwd.call_args_list, [call("assets"), call(self.remote)])
        ftp.delete.assert_called_once_with("gitnote-deploy-proof.txt")

    @patch("simply.fetch", return_value=(None, b"proof"))
    def test_failed_stage_only_cleans_temporary_uploads(self, fetch):
        with patch("simply.FTP_TLS") as factory:
            ftp = factory.return_value
            ftp.storbinary.side_effect = [None, None, ftplib.error_temp("426 transfer aborted")]
            with self.assertRaises(ftplib.error_temp):
                simply.publish(ftp, self.files, self.remote, "proof")
        ftp.rename.assert_not_called()
        self.assertEqual(ftp.delete.call_args_list, [
            call("gitnote-deploy-proof.txt"),
            call("assets/editor.hash.js.gitnote-proof.tmp"),
            call("sw.js.gitnote-proof.tmp"),
        ])

    @patch("simply.request")
    def test_redirect_must_target_the_dedicated_https_root(self, request):
        request.return_value = (301, {"Location": simply.ORIGIN + "/"}, b"")
        simply.verify_redirect()
        request.return_value = (301, {"Location": "https://example.com/"}, b"")
        with self.assertRaises(ValueError):
            simply.verify_redirect()

    @patch("simply.fetch")
    def test_verifies_both_documents_and_service_worker(self, fetch):
        policy = {key: "expected" for key in simply.HEADER_NAMES}

        def respond(path):
            headers = HTTPMessage()
            for key, value in policy.items():
                headers[key] = value
            worker = path.startswith("/sw.js?")
            headers["Content-Type"] = "text/javascript" if worker else "text/html"
            name = path.split("?", 1)[0].lstrip("/") or "index.html"
            return headers, self.files[name]

        fetch.side_effect = respond
        simply.verify_release(policy, "proof", self.files)
        self.assertEqual(fetch.call_args_list, [
            call("/?gitnote-deploy=proof"),
            call("/index.html?gitnote-deploy=proof"),
            call("/sw.js?gitnote-deploy=proof"),
            call("/assets/editor.hash.js?gitnote-deploy=proof"),
        ])

        fetch.side_effect = [
            respond("/?"), respond("/index.html?"), respond("/sw.js?"),
            (HTTPMessage(), b"stale asset"),
        ]
        with self.assertRaisesRegex(ValueError, "checked build at /assets/editor"):
            simply.verify_release(policy, "proof", self.files)

        headers, body = respond("/sw.js?")
        headers.replace_header("Content-Type", "text/html")
        fetch.side_effect = [respond("/?"), respond("/index.html?"), (headers, body)]
        with self.assertRaisesRegex(ValueError, "JavaScript"):
            simply.verify_release(policy, "proof", self.files)

        del headers["Content-Security-Policy"]
        fetch.side_effect = [respond("/?"), respond("/index.html?"), (headers, body)]
        with self.assertRaisesRegex(ValueError, "Content-Security-Policy"):
            simply.verify_release(policy, "proof", self.files)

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
