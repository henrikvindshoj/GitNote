# Deploy GitNote Web on Simply.com

GitNote Web is published at `https://git-note.vindshoej.dk/`. The deployment workflow tests the locked npm install with the dependency audit, formatting, unit tests, type checking, production build, and Playwright. A separate production job downloads that run's checked `apps/web/dist/` artifact. The existing Web workflow continues to run independently.

## One-time hosting setup

1. Confirm that the Simply.com product includes Apache web hosting and FTPS. In **Website → Subdomains**, create `git-note.vindshoej.dk` and map it to a dedicated folder named `git-note`, separate from the main site's `public_html`. Simply.com fixes the folder mapping when creating a subdomain. [Simply.com subdomain setup](https://www.simply.com/en/support/faq/general/111-setting-up-subdomains/)
2. At the authoritative DNS provider, check the records for `git-note` in the `vindshoej.dk` zone. Use the A record pointing to the web server shown for this hosting product. Set an AAAA record only if Simply.com provides the product's IPv6 address. Remove any conflicting record for this hostname and leave the apex, mail, and other subdomains alone. [Simply.com DNS records](https://www.simply.com/en/support/faq/domain/339-about-dns-records/)
3. In **Website → HTTPS Protection**, choose a certificate that covers `git-note.vindshoej.dk`, such as Let's Encrypt DV, then enable **Forced HTTPS** for the hostname. Keep `/.well-known/` available for certificate renewal. Confirm HTTP redirects to the HTTPS root and HTTPS loads without a certificate warning. [Simply.com HTTPS setup](https://www.simply.com/en/support/faq/general/123-https-ssl-protection/)
4. In File Manager or an FTPS client, verify the existing dedicated FTP-visible directory. The workflow accepts an absolute path ending in `/git-note`, for example `/git-note` if that is the actual FTP mapping. The control panel's filesystem path may differ. Find the product's FTP login details there. GitNote uses explicit FTPS at `ftp.simply.com:21`, passive transfer, and certificate and hostname verification for the encrypted control and data connections. The product login may also have access to other sites. [Simply.com FTPS settings](https://www.simply.com/en/support/faq/ftp/76-setting-up-ftp-and-ftps/)
5. Place a temporary `index.html` in the dedicated directory and confirm the HTTPS root serves it with status 200. Reserve the root `.htaccess`, `index.html`, `sw.js`, `icon.svg`, `manifest.webmanifest`, and the build's filenames under `assets/` for GitNote. If a custom `.htaccess` already exists there, back it up and move any required host directives into the hosting configuration before enabling deployment. The build supplies the GitNote `.htaccess` from the same policy as `dist/_headers`. Apache applies the directives to the HTML and service worker and serves `sw.js` as JavaScript. Keep the parent site and host-managed directories such as `/.well-known/` in place.

## One-time GitHub setup

Create an environment named `production` in **Settings → Environments**. Restrict its deployment branches to the repository's default branch. Configure these values directly in GitHub.

| Location | Kind | Name | Value |
| --- | --- | --- | --- |
| `production` | Environment secret | `SIMPLY_FTP_USERNAME` | Simply.com product FTP username |
| `production` | Environment secret | `SIMPLY_FTP_PASSWORD` | Simply.com product FTP password |
| `production` | Environment variable | `SIMPLY_REMOTE_DIR` | Verified absolute FTP directory ending in `/git-note` |
| **Secrets and variables → Actions → Variables** | Repository variable | `SIMPLY_DEPLOY_ENABLED` | `true` once the hosting setup is ready |

After setup, push to the default branch or select it under **Actions → Deploy GitNote Web → Run workflow**. Pull requests and other branches run applicable checks. Only a successful, enabled default-branch run can reach publication, and the deploy job checks the current default-branch head before connecting. FTP credentials are available only in the publishing step. The app needs no GitHub token in CI or in its build.

The deploy job verifies HTTPS and the redirect, uploads and removes a unique probe to check the folder mapping, stages all production files, then renames them into place with `index.html` last. The workflow compares fresh HTTPS responses with the artifact and checks CSP, frame denial, MIME-sniffing protection, referrer policy, permissions policy, HSTS, and the worker MIME type. Existing hashed files remain available for older clients. Publication uses per-file renames, so an interrupted rename sequence can leave a partial release. Retry the current default-branch run after fixing the reported failure, or merge a revert to restore a previous build through the same gate. Set `SIMPLY_DEPLOY_ENABLED=false` to prevent future runs from deploying.

## First-deployment acceptance

The hosting and browser checks below require the live origin and a completed deployment.

1. Check that the job verified the production responses at `/`, `/index.html`, and `/sw.js`. For manual inspection, make fresh GET requests to those URLs with `curl -fsS -D - -o /dev/null` and compare the HTTPS headers with `dist/_headers`. Check the HTTP redirect separately with `curl -sS -D - -o /dev/null http://git-note.vindshoej.dk/`.
2. In a fresh browser profile, open the deployed app and download a public test repository anonymously. In DevTools, confirm the service worker controls the page and Cache Storage contains the shell and site assets. Inspect the cache after a GitHub download and confirm it contains no GitHub API responses.
3. Go offline, close and reopen the GitNote tab, edit a downloaded note, and reload. Confirm the edit and pending change are visible and **Sync changes** is disabled.
4. Go online and connect using a user-supplied fine-grained token for a disposable private repository. Download it and sync a throwaway edit. Disconnect or reload and confirm that authenticated actions require reconnecting while the copies and unsynced edits remain. Open the same browser profile after another deployment and verify that those copies and edits remain on the same origin. Copies made on localhost or another origin stay in that origin's IndexedDB.

Run the mocked deployment tests from `apps/web` with `python3 -B -m unittest discover -s deploy`. Run `python3 -B deploy/simply.py --check` after building to validate the local artifact without contacting the host.
