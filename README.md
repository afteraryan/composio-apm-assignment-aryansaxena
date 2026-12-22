# OAuth app setup guides: look up any app, get a checked setup guide

This is my assignment for the APM, Integrations role at Composio.

You type the name or website of an app (Slack, Xero, Miro, or one nobody has looked at yet). Agents research it live and write a guide that a developer can follow and share: how hard the setup is, how long it takes including any approval wait, the exact steps, what can block approval, and which steps an AI agent can do and where a person must take over. Every statement in a guide is labelled with how well it is backed up. After the guide is written, an agent tries the setup for real in a browser and reports what happened.

- Live site: https://composiooauth.afteraryan.com
- Video for the reviewers of this assignment: https://youtu.be/K3N-RcSmZnM
- Source code: https://github.com/afteraryan/composio-apm-assignment-aryansaxena

## The problem: two kinds of app, and a registration in between

Two apps are involved in every connection:

- **The developer's app.** A new AI app or agent that wants to read or act on a user's data.
- **The provider.** The existing app where that data lives: Gmail, Slack, Notion, Salesforce.

Before the provider will show its "Allow this app?" screen to a user, the developer must register an OAuth app with the provider and sometimes pass a review. Every provider has different forms, rules and waiting times. Nobody says up front whether it takes ten minutes or six weeks, or what will get the app rejected.

So the developer searches the **provider's** name in this tool, never their own app's name. The guide answers the questions they have at that moment: can I skip this because Composio already has an app for it, how much work is it, how long will I wait, what will stop me, and what can my agent do for me.

## How to use it

1. **Open a library guide** from the home page. The guides differ a lot in difficulty and waiting time:
   - **Self-serve** (you create the app and anyone can connect): Airtable, Asana, Atlassian, Calendly, Fakturoid, GitHub, Hugging Face, Linear, LinkedIn, Moneybird, Notion, Pipedrive, Salesforce, Slack, Stripe, Trello, Typeform.
   - **Capped until review** (a limited number of users can connect before a review): Dropbox.
   - **Review required** (outside users can connect only after the provider reviews the app): Figma, Intercom, Xero, Zoom.
   - **Gated** (a partner programme or a strict review before anyone outside can connect): Gmail, HubSpot, Mercury.
   - **Not enough evidence to rate** (too many facts could not be confirmed, so no rating is shown): Discord.
   - **No OAuth** (the guide explains that the provider does not offer it): Plausible Analytics.
2. **Search any app that uses OAuth**, including one that is not in the library. You watch the agents work live: the research, the guide being written, the checks, and then the walkthrough agent's own browser. A new guide takes a few minutes.
3. **Click a small number in the text** of a guide. It shows the claim, its evidence label, the quote and the source page.
4. **Open the run in the sidebar** of a guide page (`/guides/<app>`). While a run is going, the sidebar is open. For a finished guide it is minimized. The run receipt shows the time, tokens and cost of every step.
5. **See how a guide was checked.** Each guide has an evidence page, for example https://composiooauth.afteraryan.com/guides/airtable/evidence. It shows how the guide was checked, every claim with its quote and source, every correction and why, and what our agent saw when it tried the setup, with its videos. One page covers all guides at once: https://composiooauth.afteraryan.com/evidence shows how every guide is checked, and how many claims in each guide are verified, corrected or unverified.

Opening an existing guide is free. Researching a new app is limited per visitor and per day, and stops when the server's spending limit is reached. If you hit a limit, the page says so plainly, and the library guides still open.

## How a guide is made: the agents, in order

A search runs these steps (`lib/agent/run.ts`). The agents use the Claude Agent SDK.

1. **Name check (Haiku).** Decides which provider the text names, or that there is none. A saved guide for the same app is returned without a new run.
2. **Composio check (code).** Reads Composio's public list of apps and finds the provider by exact name or slug. The answer is one of: Composio has a shared app you can use, you bring your own app, or Composio cannot connect it yet.
3. **Four searchers (Sonnet), at the same time.** Each owns one group of questions: how to create the app; review rules and official waits; waits that developers report; cost and other ways to connect. They read pages with our own reader, which keeps the raw text, and use a headless browser when a page only shows text after JavaScript runs.
4. **Writer (Sonnet).** Writes the guide only from the searchers' findings and the pages they read. It has no search tool. Every claim carries its source address and a quote.
5. **Quote check (code).** Looks for every quote, word for word, in the raw text of its source page.
6. **Second check (a separate Sonnet call).** Sees each claim with its quote and the text around it, and judges whether the quote itself states the claim.
7. **Corrections (Haiku).** A claim the second check does not fully support is rewritten to say only what its quote supports. The first wording and the reason are kept and shown on the evidence page.
8. **Difficulty by rule (code).** The difficulty tier is computed from yes, no or unknown facts (`lib/guide/difficulty.ts`), not from a model's opinion.
9. **One walkthrough agent (Sonnet) tries the guide.** See the next section.

## What the walkthrough agent does

In one browser and one test account, one agent works through every way to get access to the provider's data, one method after another:

1. **Checks the guide without an account:** the steps, the links and the "Allow access" page.
2. **Does the main method:** signs up for a developer account and registers the OAuth app with Composio's redirect address. Each run signs up with a fresh Gmail "+" test address. The password is made by code; the model never sees it, and it is stored encrypted.
3. **Tries every alternate method** the guide lists and any it finds itself. Alternate methods are other routes to users' data besides registering in the provider's console: an MCP server, API keys, a partner programme, and so on.

It names the method on every action. Code gives each method a fair share of the time, and each method ends with one result: worked, blocked, or not tried, with the agent's own reason. On the guide page, what the provider's docs say about a method and what our agent found are kept apart.

**Creating an app by code.** Some providers publish an address where software can register an app by itself. When the agent finds one in a provider's settings file or docs, it asks code to register an app there. Code checks the address first (https, on the provider's own domain, read in this run), then sends one fixed request: a test app name, Composio's redirect address, no personal details and no secret. Each provider is tried once, ever, and the client ID is never kept.

**Code stops the agent wherever a real person is needed.** If a site shows a robot check or CAPTCHA, or asks for a phone number, card details or a document, code stops that method at once, and the guide says a person is needed there. The agent then goes on with the other methods. It never pays for anything and only visits public websites. Passwords, email addresses and client IDs are blurred in every screenshot and video. On the server, the agent's browser runs as a separate user that cannot read the app's files or keys. These rules are in code, not in the agent's instructions, so nothing a web page says can talk the agent past them.

You can watch the agent's browser live during a run, and each method gets its own video afterwards.

## How evidence is labelled and checked

The labels come from code, never from the model. The agent cannot mark its own work as verified. A claim shows one of these labels:

- **Quote supports the claim:** the quote was found on the page and the second check agrees it states the claim.
- **Quote found, claim goes further:** the quote is real, but the claim says more than it.
- **Quote found, not yet checked:** the quote is real; the second check has not judged it.
- **Web address checked by code:** code opened a public address and recorded the answer.
- **Quote not found:** a source is named, but the quote is not on that page.
- **Unverified:** no source proves it. It is shown as an open question.

Separately, a step gets "Agent did this" only when our agent or code actually did that action and it worked. Looking at a page never counts.

Code only judges what it can really check: that a quote is on a page, that an address is public and on the provider's domain. It does not override what the agents wrote with word guesses.

### A sample checked against sources and real setup attempts

**Miro (run on 12 December 2026, 7 min 51 s, $2.10 estimated):**

- What sources support: 69 of 69 quotes were found word for word on their pages.
- What was corrected: 5 claims were rewritten after the second check said their quotes did not fully support them.
- What could not be verified: 16 claims had no source that proves them. They stay in the guide, labelled unverified.
- What the walkthrough found by trying: Miro refused the "+" test email address. With the plain address, sign-up hit a reCAPTCHA, so code stopped the sign-up there and marked it as needing a person. Miro's MCP server, however, let our code register an app with no account at all (HTTP 201). That registration works for Miro's MCP server only, not for its normal REST API.

**Earlier findings from creating apps by code:**

- Airtable's setup guide describes only its developer console, but open registration worked: an app was created with no account. A person then connected that app to their own Airtable account and read Airtable's normal API through it.
- Dropbox publishes a registration address, but it refuses requests.

Both are cases where reading the docs alone would have given the wrong answer.


## Key decisions, and why

1. **A real agent tries to set up the app, by every method it can find.** After the guide is written, an AI agent does what a developer would do. It signs up with a real email address, registers the OAuth app with Composio's redirect address, and then tries every other way to reach the app's users' data, such as an MCP server or an API key. For each method it reports whether it worked, was blocked, or could not be tried, and why. Docs are often wrong or incomplete (Airtable, Dropbox and Miro above), so the guide says what actually happened, not only what the docs claim. On the guide page, what the docs say about a method and what our agent found are kept apart.
2. **Every claim shows how far it can be trusted, and links to its source.** Each statement in a guide carries a small number. Clicking it shows whether the claim is verified or unverified, the exact quote it rests on, and a link to the page the quote came from, so anyone can check it.
3. **You can watch the agents work.** While a guide is being made, the page shows each agent's progress, and then the walkthrough agent's browser live as it signs up and tries each method. Afterwards, every method has its own video and screenshots.
4. **The time and cost of every agent are public.** Each run has a receipt that anyone can open: every step, the model it used, its tokens, how long it took and what it cost. The Miro run above took 7 minutes 51 seconds and cost $2.10.
5. **Code checks the evidence, not the AI.** Models are good at finding and summarising pages, and bad at grading their own work. So code confirms that every quote really appears, word for word, on the page it cites. A separate AI then checks that the quote actually says what the claim says, and claims that fail are corrected or marked unverified. The labels are set by code.
6. **The agent works on its own, but code stops it wherever a real person is needed.** A robot check or CAPTCHA, a phone number, card details or a document stop that method at once, and the guide says a person is needed there. These rules are in code, because a web page can argue with an agent's instructions but not with code.
7. **Guides are written for a developer who connects through Composio.** If Composio already has a shared app for the provider, the guide says the developer can skip the setup. Otherwise the redirect address is Composio's, one step creates the auth config in Composio, and there are no steps for writing OAuth code, because Composio runs the sign-in flow.
8. **Two times, not one.** The guide gives the time until your own account can connect, and the time until anyone can connect. A wait the provider states and a wait developers report are kept apart, because they often differ.
9. **Analytics (optional).** To learn whether the guides help developers: which apps they open, which apps they search for that the library does not have yet (what to add next), whether they hand a guide to their AI agent by copying its prompt, and where live runs fail or cost too much. Recordings show where a reader gets stuck on a guide page.

## Limitations

- **Approval waits are not measured.** They are taken from the providers' documentation and from developers' reports, and many are unknown. No person and no agent submitted an app for review and timed the wait.
- **Many providers stop sign-up at a CAPTCHA or a phone check.** The agent stops there by design, so for those providers the main method ends as "needs a person". Some providers also refuse "+" email addresses.
- **The agent cannot run providers' command-line tools.** It never downloads or runs a provider's own program, because the server has no sealed sandbox for untrusted programs. Routes that only work through such a tool are not tried.
- **Creating an app proves it can be created, not that it works with every API.** Most providers that allow registration by code allow it only for their MCP server (Miro is an example). Test apps stay at the provider unless it offers a way to delete them.
- **Only one setup has been followed end to end by a person** (the Airtable connection above). No console steps in any guide have been followed by a person.
- **A guide is a snapshot of the docs on the day it was made.** A quote proves a page said something on that day, not that the page is current or right. Pages that block automated reading cannot be quote-checked; those claims stay labelled "quote not found".
- **The library is a sample, not 100 apps.** The assignment's goal is 100; this shows a varied set plus the live flow for any other app.
- **Unverified claims are shown, not hidden.** Some guides have many of them (16 in the Miro run). They are open questions, not findings.
- **Corrections rewrite the claim text,** but the yes, no or unknown facts behind the difficulty tier are not re-derived from the corrected text.
- **Cost figures are estimates** from the Agent SDK's price table, not the bill.
- **The server is one instance.** Runs in progress live in memory, so a deploy cuts off a run in progress.
- **Per-visitor limits depend on the client address** the host reports; this has not been tested with many real visitors at once.

## Adult websites are refused: what happened and how it was fixed

On 23 December 2026, starting at 3:12 am IST, visitors to the live site generated guides for three adult websites. The tool had no rule against it, so it researched them like any other app and published the guides, two of them with a recording of the agent's browser.

- **3:12 am IST:** the first guide was requested. Two more followed at 3:16 am IST.
- **3:19 am IST:** I saw it and started on a fix.
- **3:40 am IST:** the fix was live, 21 minutes later.

Known adult websites are now refused before any research starts. For websites not on the list, the AI check that runs before research also decides whether the site is adult. It was tested on five real adult websites that are not on the list and on the page text of six made-up ones, three adult and three harmless, and got all 11 right. The three guides are removed from the website.

What can still get through: a website whose page does not look adult and that web search knows nothing about.

## Run it locally

You need Node 24 (the version the server uses; Node 20 or newer should work) and a logged-in Claude Code on the same machine. Local runs use that login, so no API key is needed.

```
npm install
npm run dev
```


Other commands:

- `npm test` runs the unit tests. No test calls a model.
- `npm run guide -- "HubSpot"` writes a guide from the command line. Add `--refresh` to redo an existing one.
- `npm run recheck` re-runs the second check and the corrections on the saved guides.
- `npm run build` makes a production build.

Guides are plain JSON files in `data/guides/`. Run logs go to `data/runs/` and are not committed.

**Environment settings.** All are listed and explained in `.env.example`. Local runs need none of them. Do not set `ANTHROPIC_API_KEY` locally unless you want to pay per run: a key in the environment overrides the Claude login.

- Server only: `ANTHROPIC_API_KEY`, `ADMIN_SECRET` (for re-running guides and the admin spend page).
- For the walkthrough's sign-up: `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD` (a Gmail account the agent signs up with, through "+" addresses), and `TEST_ACCOUNTS_KEY` (encrypts the stored test passwords).
- Switches: `GUIDE_WALKTHROUGH=off` skips the walkthrough, `GUIDE_REGISTRATION=off` never sends a registration request, `GUIDE_BROWSER=off` never opens a browser. `WALKTHROUGH_MAX_USD` and `WALKTHROUGH_MAX_MINUTES` limit the walkthrough.
- Spending limits: `SPEND_CAP_USD`, `RUN_MAX_USD`, `VISITOR_SEARCHES_PER_DAY`, `DAILY_NEW_GUIDES` and others, with defaults in `lib/spend/config.ts`.

## How it is deployed

- One always-on container built from the `Dockerfile`, with one disk for visitor-made guides, run logs and the spend record. It runs on Railway.
- The `main` branch is for development and deploys nothing. The `production` branch is what the server runs. `npm run ship` moves `production` to `main`.
- On start, the server copies the committed library guides onto its disk. Guides made by visitors are kept across deploys.
- Secrets live only in the host's environment variables, never in the repository.
- It runs on an always-on container rather than serverless functions, because the Claude Agent SDK starts a long-lived program for each agent.
- `/api/health` shows which commit is live.

More detail is in `docs/DEPLOYMENT.md`.

## How it was built

I built this with Claude Code, over 496 commits and 110 merged pull requests in a private repository. This public repository is a clean copy of that code. How I used agents to build it, and how the agents inside the product work, is shown in the video for the reviewers (link at the top).
