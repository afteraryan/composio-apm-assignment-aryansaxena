# Deployment: how the app runs on a server

Written on 2026-12-10. This is the single document for the deployment work: what was decided, how it works, the phases and their status. Update the status table as work happens.

## The live server as of 2026-12-11

- **Address:** https://composiooauth.afteraryan.com (a CNAME and a TXT record at GoDaddy point it at Railway).
- **Host:** Railway, Hobby plan, region US East, one service with one volume mounted at `/data`. It deploys from the `production` branch.
- **Variables set in Railway:** `ANTHROPIC_API_KEY`, `ADMIN_SECRET`, `NTFY_TOPIC`, `PORT=3000`, `SPEND_CAP_USD=45`, `SPEND_ALERT_USD=25,40`, `POSTHOG_KEY`, `POSTHOG_HOST=https://eu.i.posthog.com`.
- **Analytics (PostHog, optional):** `POSTHOG_KEY` is the PostHog project key (`phc_...`) and `POSTHOG_HOST` the ingestion host (US when unset). Both are read when a page is served, so they are plain Railway variables and need no Docker build argument. Without `POSTHOG_KEY` nothing is loaded or sent. Browser events go through the site's own `/ingest` address (`app/ingest/[...path]/route.ts`), which forwards them to PostHog without cookies or the visitor's IP address. Session replay masks every input and private values and never records `/admin` (`components/Analytics.tsx`). The server also sends run events, one AI Observability event per model a run used, and a copy of its console output to PostHog Logs with secrets and email addresses replaced (`lib/analytics/server.ts`, `lib/analytics/logs.ts`); Railway's own log view is unchanged.
- **The PostHog project (set up on 2026-12-14):** a separate organization on the free plan, project "Composio OAuth guides", EU region. Products in use: product analytics, web analytics, session replay, error tracking, AI Observability and logs. In its settings "Discard client IP data" and "Record user sessions" are on. Visits from the owner's own browser are counted like any visitor's.
- **Test accounts' passwords:** the walkthrough lists each test account it made in `/data/test-accounts/<slug>/accounts.json` (`lib/agent/account-store.ts`): the email address readable, the password encrypted. The key is the Railway variable `TEST_ACCOUNTS_KEY` (32 random bytes, base64 or hex); without it no password is stored and every run makes a new account. Passwords saved unencrypted before 12 December 2026 are dropped at the start of each run. Only the app's user can read that folder; the browser runs as its own user, `chrome`, which cannot (`scripts/chromium-isolated.sh`, checked by `.github/workflows/browser-isolation.yml`).
- **Limits in force:** the app stops new runs at $45 of estimated spend and alerts at $25 and $40. The Anthropic Console has a $50 monthly limit on the organization, with emails at $25 and $45. The app's limit is set below the Console's on purpose, so visitors get a plain message instead of runs failing halfway.
- **First build:** the Dockerfile built and started on the first try. The only problem was the port (see "Setting up Railway the first time", step 7).
- **First paid run on the server (Typeform, not in the library):** a complete guide in 3.5 minutes, estimated cost $0.87, 60 claims of which 38 were confirmed by quote. Memory peaked near 450 MB and idles near 50 MB.

Not yet checked on the server: a phone alert arriving, whether two different visitors get different ids, and `npm run ship` against the real repository (the `production` branch was first created by a direct push).

## Decisions

- **The research agent stays on the Claude Agent SDK**, locally and on the server.
- **The server uses an Anthropic API key.** It is paid from the $100 of monthly API credit that comes with Aryan's Max plan. When the credit runs out, requests stop; the card is not charged unless auto-reload is turned on in the Console.
- **Local runs use the Claude subscription login.** No API key is ever set on the laptop (not in `.env.local`, not in the shell profile), because a key in the environment always wins over the login.
- **A subscription login is never used on the server.** Anthropic's rules do not allow a public site to run on a personal plan.
- **Host: Railway, Hobby plan** ($5 a month, which includes $5 of usage). The free plan has 0.5 GB of memory and sleeps, so it cannot run this app.
- **One always-on container with one disk.** The Agent SDK starts a long-lived program per agent, which serverless hosts such as Vercel cannot hold.

## How a change reaches the server

There are two branches.

- `main` is for development. Pushing to `main` deploys nothing.
- `production` is what the server runs. Railway watches it and redeploys on every push.

To ship, run `npm run ship` on a clean, pushed `main`. It moves `production` to the same commit and pushes it. Railway builds the Dockerfile and the new version is live in a few minutes.

To roll back, push an older commit to `production`, or use the redeploy button on an older deployment in Railway.

A deploy restarts the server. A run that is in progress at that moment is cut off, so check the spend page for an active run before shipping.

## How a guide made locally reaches the server

1. `npm run guide -- "<app>"` on the laptop. It runs on the subscription.
2. The guide is saved in `data/guides/`. Commit it to `main`.
3. `npm run ship`.
4. When the server starts, it copies the committed guides onto its disk. For each guide file, in this order:
   - the server has no copy, or an invalid one: copy;
   - the committed guide's `generatedAt` is strictly newer: copy;
   - both have the same `runId` and the content differs: copy (a recheck or a hand edit in the repo keeps `generatedAt` and `runId`, so this is how those fixes reach the server);
   - otherwise keep the server's copy, including a guide from another run, such as one an admin re-run or a visitor made on the server.
   A guide without a `runId` cannot use the third rule. For those, equal `generatedAt` with different content is copied. A guide whose file was replaced brings its logo with it. Nothing on the server is ever deleted, and guides that visitors generated on the server are kept. The rules are in the header of `lib/guide/seed.ts`.

## What lives where

| Thing | Lives in | Survives a deploy |
|---|---|---|
| Code and library guides | Git, built into the container image | Yes |
| Visitor-generated guides, run logs, spend record | Railway disk, mounted at `/data` | Yes |
| Run records of library guides (`data/runs/<runId>.json`) | Git, built into the image, copied onto the disk at start when missing | Yes |
| API key, admin secret, alert topic | Railway secrets | Yes |
| A run in progress | Server memory | No |

## Spending limits

| Limit | Value | Where it is enforced |
|---|---|---|
| Hard stop for the server's key | $60 | Anthropic Console, workspace spend limit |
| Stop new runs | $60 total spend | The app's spend record on the disk |
| Alert to Aryan's phone | At $25 and at $50 | The app, through ntfy |
| One run | $3.50 across all its queries (`RUN_MAX_USD`), server only | The app |
| One searcher | At most $0.75 (`SEARCHER_MAX_USD`) | The app |
| Kept for the checks | $0.80 (`CHECKS_RESERVE_USD`), taken from the writer's share | The app |
| New guides per visitor | No limit by default; a positive `VISITOR_NEW_GUIDES_PER_DAY` sets one | The app |
| Guides written at once | 2; a new guide waits in a queue of at most 10 (`RUN_QUEUE_MAX`) and starts when a slot frees | The app |
| New guides for the whole server | 15 added each day (`DAILY_NEW_GUIDES`), unused ones carry over, up to 40 (`NEW_GUIDES_BALANCE_MAX`), admin runs exempt | The app |
| Paid name checks and new runs per visitor | 20 a day (`VISITOR_SEARCHES_PER_DAY`); each paid name check and each new run counts one, and a request is not counted twice | The app |
| One run's total time | 25 minutes (`RUN_MAX_MINUTES`) | The app |
| Triage calls at once | 2 (`TRIAGE_MAX_CONCURRENT`) | The app |
| Re-running an existing guide | Needs the admin secret | The app |

The cost figures the app sees are estimates that the Agent SDK computes from a built-in price table. The Console limit is the real backstop.

## Phases

| Phase | What it contains | Status |
|---|---|---|
| 1. Make the app run in a container | Dockerfile, disk seeding on start, login check, keep-alive on the progress stream, health check, `production` branch and `npm run ship` | Done. Running on Railway since 2026-12-11; the `production` branch exists and `npm run ship` has deployed every release since (last: 2026-12-12, commit 07652b1) |
| 2. Spending limits and alerts | Spend record, stop at the cap, alerts, per-run cap, per-visitor limit, admin secret for re-runs, private spend page | Running on the server since 2026-12-11 with real model calls. Unit tested with stubbed model calls. Not yet seen on the server: a test alert and a visitor refused by a limit |
| 3. Prove it before going live | Build and run the container, generate one guide for an unseen app, measure memory, trigger a test alert and a test limit | Partly done on 2026-12-11, on Railway itself (Docker is not installed locally). Done: the build, one guide for an unseen app (Typeform), memory measured. Not done: a test alert, a test limit |
| 4. Go live | Railway project, disk, secrets, first deploy, one live guide checked in a browser, README | Live since 2026-12-11 at https://composiooauth.afteraryan.com (hosted on Railway). Done: project, disk, variables, domain, first deploy, guides checked in a browser, README, `npm run ship`. Not confirmed: the spend page checked on the server |

### How the spending limits work

Every figure here is an estimate. The Agent SDK computes `total_cost_usd` from a built-in price table; it is not the bill. The limits protect the server only when `GUIDE_DEPLOYED=1` (the Dockerfile sets it). Locally nothing is limited, but the spend record is still written.

- **Order of checks for a search:** junk input, then a free lookup of the typed text as a guide address, then a free spelling check against the library (a sure misspelling of a library guide, such as "gronola", gets "Did you mean Granola?" and no run), then (server only) the key must be set, then triage (see below; it may also answer with a question instead of a run), then join a run in progress, then a saved guide, then a check that the queue is not full, then the visitor's daily limit (only when one is set) and the server's daily limit, then the spending cap, then a second look for a run for the same app that started meanwhile, then start (or join the queue when two runs are already going). Saved guides and joining a run cost nothing and are never limited.
- **Saved guides that never finished:** on the server, a saved guide whose status is incomplete is not returned to a visitor. A search for it starts a fresh run, counted against the visitor's limits and the cap like any new run. The admin still gets the saved one. Finished answers such as "this provider has no OAuth" or "no such provider" stay cached.
- **Triage** is one small model call (Haiku, up to 2 web searches, about 1 to 2.5 cents and 10 seconds) that names the provider. Before it, when the text is a website address (typed, or pasted after "could not find"), the server opens that page for free (public addresses only, the same checks as research) and gives triage its title and first lines; a page with almost no text is read again in the headless browser, for sites built with JavaScript. Bare names are never guessed as name.com: guessed pages made typos look like real apps. Triage has five answers: a provider (the run goes on), a likely misspelling ("Did you mean Calendly?"), a real website with nothing to sign in to (the visitor may choose "Research it anyway"), no app found under that name (the visitor is asked for a link to its website), or not an app at all (refused). When triage cannot tell whether people sign in, it answers provider. The two questions return 409 with `ask`, start no run and are remembered like any verdict. After "No, research what I typed" the request carries `exact`, the free spelling check is skipped, and a misspelling answer becomes a request for the website. It is paid for and was the one step with no limit, so on the server it has its own limits, checked in this order. A verdict already known for the same input (trimmed, lower case, spaces collapsed) is reused from memory, up to 500 of them, and costs nothing. Accepted and rejected verdicts are both remembered; a failed model call never is. Otherwise: at most 2 triage calls run at once across the server, else 429 "The server is busy checking other searches"; the spending cap must not already be reached (settled spend plus held amounts), else 429 with the cap message; the visitor must have fewer than 20 paid searches today, else 429. When the triage call itself fails on the server, the search gets 503 "Live research is not available right now" and no run starts. Locally a failed call still falls back to the raw input.
- **Spend record:** `spend/ledger.json` in the data directory. A run holds `SPEND_RUN_RESERVE_USD` ($3.50) while it runs. A new run is refused when estimated spend plus holds (of runs in progress or waiting) plus its own hold would pass `SPEND_CAP_USD` ($60). When a run ends, in any way, the hold is replaced by the run's estimated cost, counting every query that ran. Triage calls are entries of their own and hold nothing. One process owns the file, with changes queued in memory, so the app cannot run as several instances. The folder `data/spend/` is ignored by git and by Docker.
- **After a restart:** holds left open by the old process are settled at the full hold amount ($3.50), except holds of runs that were still waiting (zero, see Queue), because queries that were in flight never reported their cost. This can count a little too much, never too little. The spend page can start a new period.
- **Alerts:** ntfy messages at each of `SPEND_ALERT_USD` the first time the total passes it, and once when the cap first stops a run. What was sent is stored in the file. A failed send is retried once, then logged.
- **One run:** on the server `RUN_MAX_USD` is $3.50 across all its queries. While that cap is in force each query gets a budget of the smaller of its own limit and what the run has left. A searcher gets at most `SEARCHER_MAX_USD` ($0.75; past real searchers cost $0.09 to $0.50). The writer gets at most what is left minus `CHECKS_RESERVE_USD` ($0.80), so the checks keep a slice; if that would leave the writer under $0.30 it gets what is left and the checks may be skipped. The batches of the checks that run side by side share what is left instead of each planning on all of it. A query that cannot get at least $0.02 is refused.
- **Running out of budget after the writer:** once the writer has produced a guide, running out of the run's budget in a later step (second check, corrections, answer check, text check) no longer fails the run. The remaining checks are skipped, the guide is saved with the labels its claims already have, a warning event says so, and the guide's second-check summary carries the sentence "Some checks were skipped because the budget for this run was reached." in its error field. Running out before the writer has produced a guide still fails the run, and a wrong login always does.
- **Locally:** there is no run cap unless `RUN_MAX_USD` is set, so the old per-agent budgets apply exactly as before. The searcher ceiling and the checks reserve apply only while a cap is in force.
- **How far a run can overshoot:** the SDK checks a budget only after a model response, so a query can pass its budget by one response. A run can therefore pass $3.50 by about one response per query that reached its limit, and the four searchers can each be in the middle of a response at the same moment. A query that dies without reporting a cost is counted at its full budget, except one refused for its login, which is counted at zero. We have not measured the size of one response; expect cents for the searchers and checks and up to tens of cents for the writer. Across the server, estimated spend can pass $60 by the same overshoot for each run in progress (two at most), and by the triage calls that are in flight, which are checked against the cap before they start but hold nothing.
- **Which login pays:** the first message of every query says where the credential came from. On the server a run fails when it is not the API key, and also when an answer arrives before that first message (the login is then unknown). Runs are refused (503) when `ANTHROPIC_API_KEY` is unset. Locally each run logs the login in use, and every process that runs a query (the scripts too) warns once when `ANTHROPIC_API_KEY` is set, because the run then bills the API credit and not the subscription.
- **Per visitor:** 20 searches per UTC day (`VISITOR_SEARCHES_PER_DAY`), counted in `spend/visitors.json`. A paid name check counts one. Every new run (waiting or started; not a join, not a saved guide, not admin) also counts one, unless the name check of that same request was paid and already counted, so repeating a search whose name is remembered cannot start run after run. New guides per visitor have no limit unless `VISITOR_NEW_GUIDES_PER_DAY` is a positive number (unset, empty, `0` or `off` mean no limit; `0` used to mean none allowed and now means no limit); with a limit, they are counted per UTC day too. A new guide is counted when the run is accepted and given back if the run failed before any query started, or if the request joined a run that started a moment earlier. The visitor is the client address, hashed with a salt that changes every day (IPv6 addresses by their first 64 bits, IPv4-mapped IPv6 as IPv4). Railway's docs name `X-Real-IP` as the client address header, so that is used first, then the last `X-Forwarded-For` value. Check on the real server that different people get different ids. Locally the id is the fixed word "local" and no secret file is created.
- **Per server:** a balance of new guides, kept in the same file and checked together with the visitor limit. Each UTC day adds 15 (`DAILY_NEW_GUIDES`), starting a new guide takes 1, and unused ones carry over, up to 40 (`NEW_GUIDES_BALANCE_MAX`). Example: day 1 uses none, so day 2 starts with 30; day 2 uses 5 (25 left), so day 3 starts with 40 (25 + 15, capped at 40). Days with no requests still add their 15. A guide that fails before any paid work gives its 1 back. Admin runs skip it. When the balance is 0 the message is "This demo has reached its limit of new guides for today. The guides in the library still work. Try again tomorrow."
- **Queue:** at most 2 runs execute at once (`MAX_CONCURRENT_RUNS`). A new run that finds both slots busy is accepted and waits in a first in first out queue, in memory, of at most `RUN_QUEUE_MAX` (10) waiting runs. The request gets the same answer as for a started run, so the visitor lands on the run page, which shows the stage strip and a chip below it that says "In queue" and how many guides are ahead (for example "3 ahead", then "Next"); the chip updates by itself and the page starts the run view when the slot is free. A waiting run already holds its server balance slot and its spend reserve. Every reserve is taken marked as waiting and the mark is cleared when the run starts. Reserves of waiting runs do not count in the check before the name check (which asks whether settled spend plus the reserves of runs that started has reached the cap), so a long queue does not look like the spending limit. A new request is refused with the spending limit message and alert only when settled spend plus the reserves of started runs plus its own reserve would pass the cap. When it would fit only if the waiting runs' reserves were left out, the visitor sees "Many guides are waiting to be written right now. Try again in a few minutes." with no spending limit alert (settled spend plus all reserves still never passes the cap). The same message is shown when the queue already holds `RUN_QUEUE_MAX` runs. When any run ends (success, failure or exception) the next waiting run starts. A run that cannot start (including when clearing its waiting mark fails) fails alone and gives its reserve and slot back. A second request for an app that is waiting joins that run. After a restart the queue is empty; a reserve left by a run that was still waiting is settled at zero and the visitor and server slots it held are given back. A request for a wrong or made-up name that the name check rejects starts no run and takes no slot.
- **Time limit for one run:** a run that has been executing for `RUN_MAX_MINUTES` (25) ends as failed with "The run took too long and was stopped.", its cost so far is settled, its slot frees and the queue moves on. What is cancelled: the run is given up on, no new model query starts for it, and it saves no guide. What is not cancelled: a query already in flight cannot be aborted and runs to its end (its cost after the limit may be missing from the record). Its late result is ignored.
- **Re-runs:** on the server `refresh` works only with the header `x-admin-secret`. Without it the saved guide is returned. With `ADMIN_SECRET` unset, refresh is always refused. Admin runs skip the visitor limits but are counted and capped.
- **Admin login:** `/admin/spend` shows a plain page with one password field when there is no valid cookie and a secret is configured. The form posts to `/api/admin/spend/session`; the password is never in an address. A correct password sets a cookie (`HttpOnly`, `SameSite=Strict`, `Secure` on the server, 30 days) that holds `HMAC-SHA256(ADMIN_SECRET, "admin-cookie-v1")` in hex, not the secret. A wrong password shows "Wrong password." after a one-second delay; after 10 wrong passwords within 10 minutes (counted for the whole server, in memory) the login answers 429. When `ADMIN_SECRET` is not set at all, the page answers 404 on the server. `ADMIN_SECRET` must be at least 24 characters: a shorter one turns the admin login, the spend page and re-runs off, with a warning in the log. `/api/admin/spend` gives the same figures as JSON and accepts the cookie or the `x-admin-secret` header; it answers 404 without them. Locally the page needs no password.
- **Health check:** `/api/health` answers 200 as long as the server is up, even when the data folder is not writable. This is deliberate: a failing health check would stop Railway from finishing the deploy, and the app can still show the library guides without a disk. The fields show the problem (`dataDirWritable: false`).

### Phone alerts when a guide is requested or finished

Besides the spend alerts, the server sends three more kinds of phone alert through the same ntfy topic. They are sent only on the server, only when `NTFY_TOPIC` is set, and are on by default. Set `NTFY_ACTIVITY=0` or `off` to turn them off; the spend alerts stay.

- **"New guide requested"** when a new run is accepted, started or queued. It has the app name, a short visitor tag (the first 6 characters of the hashed visitor id, never the address), how many new guides that visitor has started today (only when a per-visitor limit is set) and how many the server has left. When the run has to wait it says so, for example "Queued behind 1 other guide." It says "admin" for runs started with the admin secret.
- **"Guide finished" or "Guide failed"** when the run ends. It has the duration, the estimated cost of the run and the estimated total so far against the limit. A failure adds the error message, trimmed to about 200 characters.
- **"A visitor was refused"** when a visitor hits the visitor daily limit, the server daily limit, the spending cap, the search limit or a full queue. At most one per kind of limit per 10 minutes.

Opening a saved guide, joining a run, and junk input send nothing. Alerts never block or fail a run: a failed send is retried once and then logged. The spend page has a "Visitor" column with the same short tag, so you can check that two different people get different ids.

### Notes for phase 3

Docker is not installed on Aryan's machine (checked 2026-12-10). Either install Docker Desktop for the local test, or do the test on Railway itself before sharing the link.

## Choices made in the container

- **One stage, full `node_modules`.** The Agent SDK starts a native binary that npm installs as a per-platform package. The image keeps everything npm installed so that binary is certain to be there. It also keeps `tsx`, which runs the seeding script.
- **Base `node:24-slim` (Debian).** The glibc build of the SDK binary installs there.
- **Chromium from apt**, at `/usr/bin/chromium`. `GUIDE_BROWSER_ARGS` adds `--no-sandbox --disable-dev-shm-usage`, because Chromium's sandbox usually cannot start in a container. The cost: a browser exploit in an untrusted page would not be contained by Chromium. Mitigations: the browser only reaches public addresses, keeps nothing between pages, runs as a non-root user, is started without the server's secrets in its environment (`browserEnv` in `lib/agent/browser.ts`), and runs with `--js-flags=--jitless`, which turns off Chrome's JavaScript speed-up, the part most Chrome attacks go through. `/api/admin/browser-check` (admin only, no spend) measures the browser with and without that flag. Each build reinstalls Chromium, so every ship gets its latest security fixes; `/api/health` shows the build time and Chromium version.
- **Starts as root, then drops to the `node` user.** Railway mounts a volume owned by root. Its docs suggest `RAILWAY_RUN_UID=0`, which runs the whole app as root. Instead `docker-entrypoint.sh` fixes the owner of `/data` and then runs the app as `node` (uid 1000) with `setpriv`. Do not set `RAILWAY_RUN_UID`.
- **Seed folder.** The committed guides and logos are moved to `/app/seed` in the image and merged onto `/data` at each start. Rules are at the top of `lib/guide/seed.ts`.
- **`tini` as init**, so the processes that Chromium and the agent binary leave behind are cleaned up.
- **`railway.json`.** Railway's docs call config as code deprecated. Existing files keep working until 2027-01-01, and the docs point to Infrastructure as Code. The dashboard is the alternative: the same settings (Dockerfile build, health check path and timeout, restart policy) can be typed into the service settings. After 2027-01-01, or if the file is ever ignored, set them there.

## Setting up Railway the first time

Do this in phase 4. Steps are from Railway's docs (links at the end); button names may differ slightly in the dashboard.

1. Create the `production` branch once: from a clean, pushed `main`, run `npm run ship`. It creates the branch on GitHub and says so.
2. In the Railway dashboard click **New Project**, choose the **GitHub repo** option, link the GitHub account if asked, and pick this repository.
3. Choose **Add variables** rather than **Deploy Now**, so the first deploy has its variables.
4. Open the service, then **Service Settings**. In the GitHub autodeploy section set the trigger branch to `production`. Autodeploy needs a project member whose GitHub account has contributor access to the repository.
5. Confirm the build uses the Dockerfile. `railway.json` asks for it. The build log should say a Dockerfile was used.
6. Add a volume: open the command palette (Cmd or Ctrl K) or right-click the project canvas, choose to create a volume, select this service, and set the mount path to `/data`. The Hobby plan volume is 5 GB by default.
7. In the service **Variables**, add `ANTHROPIC_API_KEY`, `ADMIN_SECRET` (at least 24 random characters; without it the spend page answers 404 and re-runs are refused) and `NTFY_TOPIC`. Also add `PORT` with the value `3000`, and enter `3000` when Railway asks which port a domain points at. Without the variable, Railway chose port 8080 for the app on the first deploy while the domain pointed at 3000, and every request got "Application failed to respond" (502). Do not add `RAILWAY_RUN_UID`. To use a lower spending limit than the default $60, add `SPEND_CAP_USD` and `SPEND_ALERT_USD`, and keep the cap below the limit set in the Anthropic Console. The Dockerfile already sets `GUIDES_DATA_DIR`, `GUIDE_DEPLOYED`, `GUIDE_BROWSER_PATH` and `GUIDE_BROWSER_ARGS`.
8. Click **Deploy** at the top of the canvas. Railway checks `/api/health` after the container starts and waits up to 120 seconds (the default is 300). A 2xx answer counts as healthy. The check runs only at the start of a deploy.
9. When the deploy is healthy, open the service settings and click **Generate Domain**.
10. Open `<domain>/api/health`. It should show `ok: true`, `dataDirWritable: true`, `browserFound: true` and the number of library guides.

What to expect:

- **Memory.** Hobby allows up to 48 GB per service and bills by use. Measured on 2026-12-11 with one run: about 50 MB idle and a peak near 450 MB during the run. Two runs at once have not been measured.
- **Short downtime on every deploy.** Railway says a service with a volume has a small outage while redeploying, even with a healthcheck.
- **A run in progress is cut off** by every deploy.

Sources: https://docs.railway.com/quick-start, https://docs.railway.com/guides/volumes, https://docs.railway.com/reference/volumes, https://docs.railway.com/reference/healthchecks, https://docs.railway.com/reference/config-as-code, https://docs.railway.com/deployments/github-autodeploys, https://docs.railway.com/builds/dockerfiles, https://docs.railway.com/reference/pricing/plans

### What Aryan does himself in phase 4

- Create the Railway account on the Hobby plan.
- Create the API key in its own Console workspace, with a $60 spend limit, and check that auto-reload is off.
- Install the ntfy app and subscribe to the alert topic.

## Backlog (not assigned to a phase)

- Show a recorded run when a live run fails or the spending limit is reached.
- Re-run guides that are older than a set number of days.
- A way to copy visitor-generated guides from the server back into the repo.
- Keep runs alive across a deploy.
- A phone alert fires when requests pass `TRAFFIC_ALERT_REQUESTS` (default 600) in `TRAFFIC_ALERT_MINUTES` (default 5); see `lib/spend/traffic.ts`. It only alerts and blocks nothing.
- A security review of the whole app. The review so far covered the spending paths and the container. Open points: guide text comes from the web and is shown on our domain, the per-visitor limit depends on the address Railway reports, and a stranger can use up the server's 15 new guides a day.
- A usage limit in Railway, so a flood of page views cannot run up the hosting bill.

## Limitations to state in the README

- One server instance. Runs are tracked in memory, so the app cannot be scaled to several instances.
- A deploy cuts off a run in progress.
- Cost numbers are estimates, not the bill.
