# Deploy git-note Web on Simply.com

git-note Web's production origin is `https://git-note.vindshoej.dk/`. The deployment workflow tests the locked npm install with the dependency audit, formatting, unit tests, type checking, production build, and Playwright. The TEST job deploys the checked artifact to https://test-git-note.vindshoej.dk/. Verify the latest main run there, then choose **Review deployments → production → Approve and deploy** in the same run. PROD downloads the identical artifact by ID and rechecks every live TEST file before publishing. Reject outdated runs. After seven days, run main again and repeat verification.

The two origins have separate browser storage and service workers. Use a disposable repository for TEST. Sync writes to the actual GitHub repository you select. The existing Web workflow continues to run independently.

## One-time hosting setup

Apply these steps to both sites. For TEST substitute `test-git-note.vindshoej.dk` and `/test-git-note` throughout. Keep their folders separate.

1. Confirm that the Simply.com product includes Apache web hosting and FTPS. In **Website → Subdomains**, create `git-note.vindshoej.dk` and map it to a dedicated folder named `git-note`, separate from the main site's `public_html`. Simply.com fixes the folder mapping when creating a subdomain. [Simply.com subdomain setup](https://www.simply.com/en/support/faq/general/111-setting-up-subdomains/)
2. At the authoritative DNS provider, check the records for `git-note` in the `vindshoej.dk` zone. Use the A record pointing to the web server shown for this hosting product. Set an AAAA record only if Simply.com provides the product's IPv6 address. Remove any conflicting record for this hostname and leave the apex, mail, and other subdomains alone. [Simply.com DNS records](https://www.simply.com/en/support/faq/domain/339-about-dns-records/)
3. In **Website → HTTPS Protection**, choose a certificate that covers `git-note.vindshoej.dk`, such as Let's Encrypt DV, then enable **Forced HTTPS** for the hostname. Keep `/.well-known/` available for certificate renewal. Confirm HTTP redirects to the HTTPS root and HTTPS loads without a certificate warning. [Simply.com HTTPS setup](https://www.simply.com/en/support/faq/general/123-https-ssl-protection/)
4. In File Manager or an FTPS client, verify the existing dedicated FTP-visible directory. The workflow accepts an absolute path ending in `/git-note`, for example `/git-note` if that is the actual FTP mapping. The control panel's filesystem path may differ. Find the product's FTP login details there. git-note uses explicit FTPS at `ftp.simply.com:21`, passive transfer, and certificate and hostname verification for the encrypted control and data connections. The product login may also have access to other sites. [Simply.com FTPS settings](https://www.simply.com/en/support/faq/ftp/76-setting-up-ftp-and-ftps/)
5. Build the web app with `npm ci` and `npm run build` from `apps/web`. Merge the directives from `dist/apache-headers.conf` into the dedicated folder's existing `.htaccess`, keeping the HTTPS redirect and any Simply.com directives. The generated block uses the same policy as `dist/_headers` and sets the worker's JavaScript MIME type. Resolve duplicate header directives so each response carries exactly one value for each required header.
6. For the first deployment, place a temporary `index.html` and a temporary `sw.js` containing only a JavaScript comment in the dedicated directory. Confirm that `/`, `/index.html`, and `/sw.js` return 200 over HTTPS with the generated headers and that both document paths serve `text/html` and `/sw.js` serves JavaScript. The app deployment replaces those placeholder files. Reserve `index.html`, `sw.js`, `icon.svg`, `manifest.webmanifest`, and the build's filenames under `assets/` for git-note. If `assets/` already exists, confirm it is a real directory inside the document root. The deploy job requires both MLSD and a Unix-style LIST response to confirm its type before staging. Keep other writers out of the deployment directory during publication.

## One-time GitHub setup

Create `TEST` and `production` in **Settings → Environments**. Restrict both to `main`. Require the owner as reviewer for `production`, allow self-review and disable administrator bypass. Leave TEST automatic. Configure these values directly in GitHub.

| Location | Kind | Name | Value |
| --- | --- | --- | --- |
| Both environments | Environment secret | `SIMPLY_FTP_USERNAME` | Simply.com product FTP username |
| Both environments | Environment secret | `SIMPLY_FTP_PASSWORD` | Simply.com product FTP password |
| `production` | Environment variable | `SIMPLY_REMOTE_DIR` | `/git-note` |
| `TEST` | Environment variable | `SIMPLY_REMOTE_DIR` | `/test-git-note` |
| **Secrets and variables → Actions → Variables** | Repository variable | `SIMPLY_DEPLOY_ENABLED` | `true` once the hosting setup is ready |

After setup, push to the default branch or select it under **Actions → Deploy git-note Web → Run workflow**. Pull requests and other branches run applicable checks. Only a successful, enabled default-branch run can reach publication, and the deploy job checks the current default-branch head before connecting. FTP credentials are available only in the publishing step. The app needs no GitHub token in CI or in its build.

Before opening the FTPS connection, the deploy job verifies that HTTP requests for `/`, `/index.html`, and `/sw.js` each redirect to the corresponding HTTPS URL. It checks the security headers and the document and worker MIME types on the canonical HTTPS URLs and on cache-busted requests. It uploads and removes a unique probe to check the folder mapping, stages all production files, then renames them into place with `index.html` last. After publishing, it rechecks the redirect and the response policy and compares every published file served over HTTPS with the artifact. It verifies JavaScript and CSS MIME types on canonical and cache-busted bundle URLs. The deployment uploads only app files, leaving the host-managed `.htaccess` in place. Existing hashed files remain available for older clients. Publication uses per-file renames, so an interrupted rename sequence can leave a partial release. Retry the current default-branch run after fixing the reported failure, or merge a revert to restore a previous build through the same gate. Set `SIMPLY_DEPLOY_ENABLED=false` to prevent future runs from deploying.

## First-deployment acceptance

The hosting and browser checks below require the live origin and a completed deployment.

1. Check that the job verified the production responses at `/`, `/index.html`, and `/sw.js`. For manual inspection, make fresh GET requests to those URLs with `curl -fsS -D - -o /dev/null` and compare the HTTPS headers with `dist/_headers`. Check the redirect for each path using the same command with an HTTP URL and without `-f`.
2. In a fresh browser profile, open the deployed app and download a public test repository anonymously. In DevTools, confirm the service worker controls the page and Cache Storage contains the shell and site assets. Inspect the cache after a GitHub download and confirm it contains no GitHub API responses.
3. Go offline, close and reopen the git-note tab, edit a downloaded note, and reload. Confirm the edit and pending change are visible and **Sync changes** is disabled.
4. Go online and add a disposable private repository with a user-supplied fine-grained token limited to it. Sync a throwaway edit. Reload and confirm that **Repository settings** shows the token is still saved and that another throwaway edit syncs without re-entering it. Clear the token in **Repository settings** and confirm that sync is blocked while the copies and unsynced edits remain. Revoke the token on GitHub afterwards. Open the same browser profile after another deployment and verify that those copies and edits remain on the same origin. Copies made on localhost or another origin stay in that origin's IndexedDB.

Run the mocked deployment tests from `apps/web` with `python3 -B -m unittest discover -s deploy`. Run `python3 -B deploy/simply.py --check` after building to validate the local artifact without contacting the host.
