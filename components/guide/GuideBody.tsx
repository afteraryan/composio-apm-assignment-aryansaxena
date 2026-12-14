/**
 * Shared by the guide page (app/guides/[slug]/page.tsx) and the run page (components/run/LiveGuidePane.tsx).
 * Moved here unchanged from the guide page on 2026-12-12; `live` and `head` were added for the run page.
 */
import { hasNoOauthSteps, otherScriptName } from "@/lib/guide/outcome";
import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import CopyButton from "@/components/CopyButton";
import AgentMenu from "@/components/AgentMenu";
import CodeBlock from "@/components/CodeBlock";
import InlineText from "@/components/InlineText";
import { displayOrder, sessionSamples } from "@/lib/guide/session-code";
import Logo from "@/components/Logo";
import { RefLine, Ref, RefsProvider } from "@/components/Refs";
import RichText from "@/components/RichText";
import { NOT_ENOUGH_EVIDENCE, type Guide, type GuideStep, type StepOwner, type TimeRange, type DifficultyLevel } from "@/lib/guide/schema";
import { numberGuide, type Reference } from "@/lib/guide/references";
import { logoSlug, logoSrc, rangeText } from "@/lib/ui/format";
import { headlineWait } from "@/lib/guide/wait";
import { MANAGED_AUTH_URL, TOOLKITS_PAGE_URL } from "@/lib/guide/urls";
import { safeUrl } from "@/lib/guide/safe-url";
import { composioSupport, loginWords, type ComposioSupport } from "@/lib/guide/composio-support";
import { totalTimeParts } from "@/lib/guide/time-format";
import { ClockIcon, DifficultyIcon, DollarIcon, ListIcon, MethodIcon, OwnerIcon } from "@/components/SideIcons";
import Meter from "@/components/Meter";
import CostReceipt from "@/components/CostReceipt";
import { costCases, costHeadline } from "@/components/cost-headline";
import Markdown from "@/components/Markdown";
import ConditionalMark, { type ConditionGroup } from "@/components/ConditionalMark";
import StepHashOpener from "@/components/StepHashOpener";
import SideNavCurrent from "@/components/SideNavCurrent";
import ImageLink from "@/components/ImageViewer";
import { AgentStoppedTag, AgentVerifiedTag, firstSentence, signUpFrames, walkFrames } from "@/components/ProofWalkthrough";
import { blockNumber, methodBlocks } from "@/lib/guide/evidence-methods";
import WalkPlayer, { type PlayerFrame } from "@/components/WalkPlayer";
import { AgentVerifiedIcon } from "@/components/EvidenceIcons";
import { HelpContacts } from "@/components/HelpContacts";
import { providerHelpContacts } from "@/lib/guide/composio-contacts";
import { PERSON_REASONS, PLAYERS, accountStep, isPrimary, primaryName, agentVerifiedSteps, methodStatuses, methodTitle, sameMethod, type Reached } from "@/lib/guide/walkthrough";
import MethodStatusTag from "@/components/MethodStatusTag";
import MethodBoxes from "@/components/guide/MethodBoxes";
import { methodsView, type MethodView } from "@/lib/guide/alternate-methods";
import { agentFriendly, agentFriendlyWays, createByCodeOpened, mainMethodWorked, mcpServerOnly } from "@/lib/guide/agent-friendly";
import { LiveSection, type LiveGuide } from "@/components/guide/LiveSection";

/** The provider's name without a bracketed note, for example "Acme" from "Acme (Acme Cloud Platform)". */
const shortName = (g: Guide) => g.provider.name.replace(/\s*\(.*\)\s*$/, "").trim() || g.provider.name;

/** The label for a wait in a step: on the provider, or on each customer's admin. */
function whoLabel(owner: StepOwner, provider: string): string {
  return owner === "customer_admin" ? "Customer's admin" : `Waiting on ${provider}`;
}

type Who = NonNullable<GuideStep["actions"][number]["who"]>;
const WHO_OWNER: Record<Who, StepOwner> = { agent: "agent", human: "you", provider: "provider", customer_admin: "customer_admin" };

/** Who acts in a step, in order of first appearance: from the agent's actions, or the step owner in older guides. */
function whoOf(s: GuideStep): StepOwner[] {
  // Newer guides do not record who does each action; they fall back to the step owner.
  const acts = (s.actions ?? []).filter((a) => a.who);
  if (acts.length === 0) return [s.owner === "agent_drafts" ? "you" : s.owner];
  return [...new Set(acts.map((a) => WHO_OWNER[a.who as Who]))];
}

/** Who a step waits on, shown only when it is not the developer: the provider (as its logo) or each customer's admin. */
const isWait = (o: StepOwner) => o === "provider" || o === "customer_admin";

function WhoTags({ g, s }: { g: Guide; s: GuideStep }) {
  const provider = shortName(g);
  const waits = whoOf(s).filter(isWait);
  if (waits.length === 0) return null;
  return (
    <span className="who-tags">
      {waits.map((o, k) => (
        <span key={o}>
          {k > 0 && <span className="who-plus">+</span>}
          {/* Icon only while the step is closed (the provider as its logo), the full text once it is opened. */}
          <span className={`owner owner-only who-closed ${whoClass(o)}`} title={whoLabel(o, provider)} aria-label={whoLabel(o, provider)} role="img">
            {o === "provider" ? (
              <Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={22} src={logoSrc(g)} />
            ) : (
              <OwnerIcon owner={o} />
            )}
            {/* A small clock on the icon's corner: this step is a wait (Aryan, 12 December 2026). */}
            <svg className="who-wait" viewBox="0 0 12 12" aria-hidden="true">
              <circle cx="6" cy="6" r="4.6" />
              <path d="M6 3.6V6l1.6 1.1" />
            </svg>
          </span>
          <span className={`owner who-open ${whoClass(o)}`}>
            <OwnerIcon owner={o} />
            {whoLabel(o, provider)}
          </span>
        </span>
      ))}
    </span>
  );
}

/** The tag before an action in an opened step: only for a wait on the provider or a customer's admin. */
function ActionTag({ g, who }: { g: Guide; who?: Who }) {
  if (!who) return null;
  const o = WHO_OWNER[who];
  if (!isWait(o)) return null;
  return (
    <>
      <span className={`owner ${whoClass(o)}`}>
        <OwnerIcon owner={o} />
        {whoLabel(o, shortName(g))}
      </span>{" "}
    </>
  );
}

const whoClass = (owner: StepOwner) => `owner-${owner}`;

/** How hard it is to start (your own account) and to launch (anyone), in plain words. */
function difficultyLine(g: Guide): string {
  const p = shortName(g);
  const f = g.facts;
  const start =
    f.selfServeCreate.answer === "no"
      ? `Hard to start: you must contact ${p} before you can create the app`
      : f.ownAccountWorksImmediately.answer === "no"
        ? `Medium to start: ${p} must act before even your own account can connect`
        : f.selfServeCreate.answer === "yes" && f.ownAccountWorksImmediately.answer === "yes"
          ? "Easy to start: you create the app yourself and it works with your own account straight away"
          : "Unknown how hard it is to start";
  const launch: Record<string, string> = {
    "Self-serve": "Easy to launch: anyone can connect without a review",
    "Capped until review": `Medium to launch: only a limited number of users can connect until ${p} approves the app`,
    "Review required": `Hard to launch: nobody else can connect until ${p} approves the app`,
    Gated: "Very hard to launch: you need a partner agreement, a paid audit or a sales contact first",
    [NOT_ENOUGH_EVIDENCE]: "Unknown how hard it is to launch: too many facts could not be confirmed",
  };
  const d = g.difficulty;
  if (d.rating === NOT_ENOUGH_EVIDENCE && d.confirmedTier && launch[d.confirmedTier]) {
    // Show what is confirmed, and say plainly that unconfirmed review rules could make it harder.
    return `${start}. ${launch[d.confirmedTier]}. It may be harder: some review requirements could not be confirmed.`;
  }
  return `${start}. ${launch[d.rating] ?? d.rating}.`;
}

/** Time for one step. A provider wait with no figure of its own falls back to the guide's approval wait. */
function stepTime(g: Guide, s: GuideStep): string {
  if (s.time && !(s.time.min === null && s.time.max === null)) return rangeText(s.time);
  if (s.owner === "provider") {
    const w = headlineWait(g.time.outsideUsers, g.difficulty.rating, "outside");
    return w.source === "unknown" ? "No figure found" : w.text;
  }
  return "Not estimated";
}

const MINUTES: Record<TimeRange["unit"], number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };

/** Steps that take days or weeks are elapsed time (often waiting on someone), not hands-on work: they are not summed. */
const isLong = (s: GuideStep) => !!s.time && (s.time.unit === "days" || s.time.unit === "weeks");

/** Total hands-on time of the given steps a person or agent does, or null if any of them has no estimate. */
function workTime(steps: GuideStep[]): TimeRange | null {
  const work = steps.filter((s) => s.owner !== "provider" && !isLong(s));
  if (work.length === 0 || work.some((s) => !s.time || s.time.min === null || s.time.max === null)) return null;
  const min = work.reduce((a, s) => a + s.time!.min! * MINUTES[s.time!.unit], 0);
  const max = work.reduce((a, s) => a + s.time!.max! * MINUTES[s.time!.unit], 0);
  if (max < 90) return { min, max, unit: "minutes" };
  const h = (m: number) => Math.round((m / 60) * 2) / 2;
  return { min: Math.max(h(min), 0.5), max: Math.max(h(max), 0.5), unit: "hours" };
}

/** ", plus 1 to 3 weeks for step 12" for each step that takes days or weeks. Step numbers are positions in the guide. */
function longSteps(g: Guide, steps: GuideStep[]): string {
  return steps
    .filter((s) => s.owner !== "provider" && isLong(s))
    .map((s) => `, plus ${rangeText(s.time!)} for step ${g.steps.indexOf(s) + 1}`)
    .join("");
}

/** The goal of a group of steps, as its heading. */
function partTitle(g: Guide, stage: GuideStep["stage"], n: number): string {
  const p = shortName(g);
  if (stage === "build") return `Part ${n}: Get it working with your own ${p} account`;
  if (stage === "launch") return `Part ${n}: Open it to everyone`;
  const who = g.stages.find((x) => x.stage === "beta")?.whoCanConnect.split(/[,.]/)[0].trim();
  return who ? `Part ${n}: Let more people connect (${who.charAt(0).toLowerCase()}${who.slice(1)})` : `Part ${n}: Let a limited number of people connect`;
}

/** Time for a group of steps: the hands-on work, plus the provider's wait if the group has one. */
function partTime(g: Guide, steps: GuideStep[]): string | null {
  const work = workTime(steps);
  const wait = steps.find((s) => s.owner === "provider");
  if (!work) return null;
  const base = `${rangeText(work)}${longSteps(g, steps)}`;
  if (!wait) return base;
  const w = stepTime(g, wait);
  return `${base}, then ${shortName(g)}'s review: ${w === "No figure found" ? "time unknown" : w}`;
}

const LEVEL_TEXT: Record<DifficultyLevel, string> = { easy: "Easy", medium: "Medium", hard: "Hard", very_hard: "Very hard" };

/** Where every difficulty level comes from, shown on hover or focus of a difficulty tag (Aryan, 13 December 2026). */
const DIFFICULTY_SOURCE = "Based on the provider's docs, not on our agent's test.";

/** A difficulty level as four squares filled up to it, then the level word. With source, hover or focus shows where it comes from. */
function LevelMeter({ level, source = false }: { level: DifficultyLevel; source?: boolean }) {
  if (!source)
    return (
      <span className={`level-meter level-meter-${level}`}>
        <Meter level={level} />
        <span className="level-word">{LEVEL_TEXT[level]}</span>
      </span>
    );
  return (
    <span className={`level-meter level-meter-${level} has-tip`} tabIndex={0} aria-label={`${LEVEL_TEXT[level]}. ${DIFFICULTY_SOURCE}`}>
      <Meter level={level} />
      <span className="level-word">{LEVEL_TEXT[level]}</span>
      <span className="side-tip side-tip-wide" aria-hidden="true">
        {DIFFICULTY_SOURCE}
      </span>
    </span>
  );
}

/** Setup difficulty: the overall level and why, then each goal with only its level. Older guides show the rule-based sentence. */
function HowHard({ g }: { g: Guide }) {
  const overall = g.overallDifficulty;
  const lines = g.difficultyLines ?? [];
  return (
    <div className="how-hard">
      <h3>
        Setup difficulty
        {overall && (
          <>
            {" - "}
            <LevelMeter level={overall.level} source />
          </>
        )}
      </h3>
      <p className="how-hard-reason">{overall ? <RichText text={overall.reason} /> : difficultyLine(g)}</p>
      {lines.length > 0 && (
        <dl className="how-hard-lines">
          {lines.map((l, i) => (
            <div key={i}>
              <dt>{l.goal}:</dt>
              <dd>
                <LevelMeter level={l.level} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** The cost values the sidebar shows, as plain text for the closed Cost section. */
function CostHeadline({ g }: { g: Guide }) {
  if (!g.cost) return <span className="notes-head-val">Not yet researched</span>;
  const head = costHeadline(g.cost);
  if (head.free) return <span className="notes-head-val">Free</span>;
  return (
    <>
      <span className="notes-head-pair">
        <span className="notes-head-key">Test</span> <span className="notes-head-val">{head.test}</span>
      </span>
      <span className="notes-head-pair">
        <span className="notes-head-key">Launch</span> <span className="notes-head-val">{head.launch}</span>
      </span>
    </>
  );
}

function Overview({ g }: { g: Guide }) {
  return (
    <>
      <h2 id="overview">Overview</h2>
      {g.overview ? (
        <dl className="overview-lines">
          <dt>How it works</dt>
          <dd>
            <RichText text={g.overview.howItWorks} />
          </dd>
          <dt>What surprises people</dt>
          <dd>
            <RichText text={g.overview.surprises} />
          </dd>
          <dt>Decide first</dt>
          <dd>
            <RichText text={g.overview.decideFirst} />
          </dd>
        </dl>
      ) : (
        <p>{g.summary}</p>
      )}
      <HowHard g={g} />
      {g.timeNotes && (
        <details className="notes-box notes-acc" id="time">
          <summary>
            <span className="step-chev" aria-hidden="true" />
            <h3 className="notes-heading">
              <ClockIcon /> Time
            </h3>
            <span className="notes-head-values">
              {(["test", "launch"] as const).map((k) => (
                <span key={k} className="notes-head-pair">
                  <span className="notes-head-key">{k === "test" ? "Ready to test" : "Ready to launch"}</span> <span className="notes-head-val">{totalTimeParts(g.timing?.[k])?.value ?? "Not yet researched"}</span>
                </span>
              ))}
            </span>
          </summary>
          <div className="notes-body">
            <Markdown text={g.timeNotes} />
          </div>
        </details>
      )}
      {g.costNotes && (
        <details className="notes-box notes-acc" id="cost">
          <summary>
            <span className="step-chev" aria-hidden="true" />
            <h3 className="notes-heading">
              <DollarIcon /> Cost
            </h3>
            <span className="notes-head-values">
              <CostHeadline g={g} />
              <ConditionalMark groups={costCases(g.cost)} />
            </span>
          </summary>
          <div className="notes-body">
            <Markdown text={g.costNotes} />
          </div>
        </details>
      )}
    </>
  );
}

function LinkIcon({ url }: { url: string }) {
  return (
    <a className="step-link" href={url} target="_blank" rel="noreferrer" title={url} aria-label={`Open ${url}`}>
      ↗ {siteOf(url)}
    </a>
  );
}

/** The site a link goes to, without subdomains: "example.com" for www.example.com or docs.example.com. */
function siteOf(url: string): string {
  const parts = hostOf(url).split(".");
  const twoPartTld = parts.length > 2 && parts[parts.length - 1].length === 2 && ["co", "com", "org", "net", "gov", "ac"].includes(parts[parts.length - 2]);
  return parts.slice(twoPartTld ? -3 : -2).join(".");
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** True for steps written with numbered clicks and Finished when. Older steps have only the details paragraph. */
const isClickStep = (s: GuideStep) => (s.clicks ?? []).length > 0 || !!s.finishedWhen || !!s.sessionCode;

/** sources: numbers of the step's claims that none of its sentences points to. */
type StepProps = { g: Guide; s: GuideStep; url: string | null; sources: number[]; walk?: StepWalk };

/** What our walkthrough agent saw in one step: verified with what it did and its frames, or the point where it could go no further. */
/**
 * What our walkthrough agent did at one guide step. `shot`: the real screen it saw there (from walkthrough.stepShots),
 * shown at the right of the step's text, with a link to that moment in the method's video on the evidence page.
 */
type StepWalk = {
  verified: boolean;
  did: string | null;
  frames: PlayerFrame[];
  stopped: string | null;
  shot?: { src: string; watch: string | null } | null;
  /** Where our agent stopped, as one sentence of its own about the page (13 December 2026 on); shown instead of `stopped`. */
  stopNote?: string | null;
  /** What our agent found that this step gets wrong or leaves out, in its own words. */
  found?: string[];
  /** This is the step from which an account is needed: "Name" is the provider's short name. */
  accountFor?: string | null;
};

/** Why our agent could go no further, in plain words, for the step where it stopped. */
const STOP_REASON: Partial<Record<Reached, (p: string) => string>> = {
  sign_in: (p) => `${p} asks you to sign in first`,
  bot_check: (p) => `${p} shows a bot check`,
  broken: () => "the address shows a different page",
  needs_account: () => "this needs an account",
};

/** At the end of an opened step our agent checked, set apart from the step: what it did, then what it saw. */
function StepWalkPlayer({ walk }: { walk?: StepWalk }) {
  if (!walk?.verified) return null;
  // A step with its own screenshot (at the right of the text) does not repeat the screenshots here.
  const frames = walk.shot ? [] : walk.frames;
  if (frames.length === 0 && !(walk.shot && walk.did)) return null;
  return (
    <div className="step-walk">
      <p className="step-walk-head">
        <AgentVerifiedIcon small />
        What our agent did
      </p>
      {walk.did && <p className="step-walk-did">{walk.did}</p>}
      {frames.length > 0 && <WalkPlayer frames={frames} label="What our agent saw" />}
    </div>
  );
}

/** The screen our agent saw at this step: a click opens it large in the page; Watch plays that moment of the video. */
function StepShot({ shot, title }: { shot: NonNullable<StepWalk["shot"]>; title: string }) {
  const alt = `What our agent saw at this step: ${title}`;
  return (
    <figure className="step-shot">
      <ImageLink className="step-shot-pic" src={shot.src} alt={alt} label="Open our agent's screenshot large">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot.src} alt={alt} loading="lazy" />
      </ImageLink>
      {shot.watch && (
        <figcaption>
          <a href={shot.watch}>Watch</a>
        </figcaption>
      )}
    </figure>
  );
}

/**
 * At the bottom of the opened step: what our agent found that the step gets wrong or leaves out (Aryan, 13 December
 * 2026: Granola's step 2 named a settings file with no registration address, and the page did not say), then where it
 * stopped, if it stopped here.
 */
function StepWalkStopped({ walk }: { walk?: StepWalk }) {
  const found = walk?.found ?? [];
  if (!walk?.stopped && !walk?.stopNote && found.length === 0) return null;
  return (
    <>
      {found.length > 0 && (
        <div className="walk-found">
          <p className="walk-found-h">
            <OwnerIcon owner="agent" />
            Our agent found this differs from the step
          </p>
          {found.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
        </div>
      )}
      {walk?.stopNote ? (
        <p className="walk-stopped">
          <OwnerIcon owner="agent" />
          Our agent could not go past this point. {walk.stopNote}
        </p>
      ) : walk?.stopped ? (
        <p className="walk-stopped">
          <OwnerIcon owner="agent" />
          Our agent could not go past this point: {walk.stopped}.
        </p>
      ) : null}
    </>
  );
}

/** At the top of the step from which the developer needs an account: says so, plainly (Aryan, 13 December 2026). */
function StepAccountLine({ walk }: { walk?: StepWalk }) {
  if (!walk?.accountFor) return null;
  return <p className="step-account">This is the sign-up step: from here on you need a {walk.accountFor} account.</p>;
}

/** A link to an address from guide data: plain text when the address is not http or https. */
function SafeLink({ url, children }: { url: string | null | undefined; children: ReactNode }) {
  const href = safeUrl(url);
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <>{children}</>
  );
}

function StepImages({ s }: { s: GuideStep }) {
  return (
    <>
      {(s.images ?? []).map((im) => (
        <figure key={im.url} className="step-image">
          <img src={im.url} alt={im.caption} loading="lazy" />
          <figcaption>
            {im.caption}{" "}
            <span className="muted">
              (screenshot from{" "}
              <SafeLink url={im.pageUrl ?? im.url}>{hostOf(im.pageUrl ?? im.url)}</SafeLink>
              )
            </span>
          </figcaption>
        </figure>
      ))}
    </>
  );
}

/**
 * A step written with clicks: the action lines, numbered clicks (with paste values in code blocks), why, screenshots,
 * Finished when, common mistake, template, link. The session code step puts why first and its code after the clicks.
 */
function ClickStepBody({ g, s, url, sources, walk }: StepProps) {
  const why = s.why && (
    <p className="why">
      <InlineText text={s.why} />
    </p>
  );
  return (
    <div className="step-body">
      <StepAccountLine walk={walk} />
      {whoOf(s).length > 1 && (
        <ul className="actions-list">
          {s.actions.map((a, k) => (
            <li key={k}>
              <ActionTag g={g} who={a.who} />
              <InlineText text={a.text} />
            </li>
          ))}
        </ul>
      )}
      {s.sessionCode && why}
      {(s.clicks ?? []).length > 0 && (
        <ol className="clicks">
          {s.clicks.map((c, k) => (
            <li key={k}>
              <InlineText text={c.text} />
              {c.paste && <CodeBlock tabs={[{ label: "Value", code: c.paste }]} label="Copy value" />}
            </li>
          ))}
        </ol>
      )}
      {s.sessionCode && <CodeBlock tabs={sessionSamples(s.sessionCode.toolkit)} label="Copy code" />}
      {!s.sessionCode && why}
      <StepImages s={s} />
      {s.finishedWhen && (
        <p>
          <span className="label">Finished when:</span> <InlineText text={s.finishedWhen} />
        </p>
      )}
      {s.commonMistake && (
        <p>
          <span className="label">Common mistake:</span> <RichText text={s.commonMistake} />
        </p>
      )}
      {s.draft && (
        <div className="draft">
          <div className="draft-head">
            <span className="label">Template you can paste: {s.draft.label}</span>
            <CopyButton label="Copy text" text={s.draft.text} />
          </div>
          <pre>{s.draft.text}</pre>
        </div>
      )}
      <RefLine numbers={sources} />
      {url && (
        <p className="step-open-link">
          <LinkIcon url={url} />
        </p>
      )}
      <StepWalkPlayer walk={walk} />
      <StepWalkStopped walk={walk} />
    </div>
  );
}

/** What a step shows once opened: the actions, details, screenshots, common mistake, template, link. */
function StepBody({ g, s, url, sources, walk }: StepProps) {
  if (isClickStep(s)) return <ClickStepBody g={g} s={s} url={url} sources={sources} walk={walk} />;
  return (
    <div className="step-body">
      <StepAccountLine walk={walk} />
      {whoOf(s).length > 1 && (
        <ul className="actions-list">
          {s.actions.map((a, k) => (
            <li key={k}>
              <ActionTag g={g} who={a.who} />
              <RichText text={a.text} copyable />
            </li>
          ))}
        </ul>
      )}
      <p style={{ whiteSpace: "pre-wrap" }}>
        <RichText text={s.details} copyable />
      </p>
      {(s.images ?? []).map((im) => (
        <figure key={im.url} className="step-image">
          <img src={im.url} alt={im.caption} loading="lazy" />
          <figcaption>
            {im.caption}{" "}
            <span className="muted">
              (screenshot from{" "}
              <SafeLink url={im.pageUrl ?? im.url}>{hostOf(im.pageUrl ?? im.url)}</SafeLink>
              )
            </span>
          </figcaption>
        </figure>
      ))}
      {s.commonMistake && (
        <p>
          <span className="label">Common mistake:</span> <RichText text={s.commonMistake} />
        </p>
      )}
      {s.draft && (
        <div className="draft">
          <div className="draft-head">
            <span className="label">Template you can paste: {s.draft.label}</span>
            <CopyButton label="Copy text" text={s.draft.text} />
          </div>
          <pre>{s.draft.text}</pre>
        </div>
      )}
      <RefLine numbers={sources} />
      {url && (
        <p className="step-open-link">
          <LinkIcon url={url} />
        </p>
      )}
      <StepWalkPlayer walk={walk} />
      <StepWalkStopped walk={walk} />
    </div>
  );
}

/** One step as a closed row: number and title, any wait on the provider or an admin, any cost, and its time on the right. Opening it shows the rest. */
function StepRow({ g, s, n, url, sources, walk }: StepProps & { n: number }) {
  const meta = (
    <span className="step-meta">
      <WhoTags g={g} s={s} />
      {/* One agent tag at most: the step worked, or our agent got here and could not go on. */}
      {(walk?.verified || walk?.stopped || walk?.stopNote) && (
        <span className="step-agent">{walk?.verified ? <AgentVerifiedTag text="Agent did this" /> : <AgentStoppedTag />}</span>
      )}
      {(s.costText || s.condition) && (
        <span className="step-extra">
          {s.costText && <span className="step-cost">$ {s.costText}</span>}
          {s.condition && <ConditionalMark conditions={[s.condition]} />}
        </span>
      )}
    </span>
  );
  return (
    <details className="step-acc" id={`step-${n}`}>
      <summary>
        <span className="step-chev" aria-hidden="true" />
        <span className="step-title">
          {n}. {s.title}
        </span>
        {meta}
        <span className="step-time">{s.timeText ?? stepTime(g, s)}</span>
      </summary>
      {walk?.shot ? (
        <div className="step-with-shot">
          <StepBody g={g} s={s} url={url} sources={sources} walk={walk} />
          <StepShot shot={walk.shot} title={s.title} />
        </div>
      ) : (
        <StepBody g={g} s={s} url={url} sources={sources} walk={walk} />
      )}
    </details>
  );
}

function Steps({ g, sources, walks }: { g: Guide; sources: number[][]; walks: (StepWalk | undefined)[] }) {
  if (g.steps.length === 0) return <p>No steps were recorded.</p>;
  // A step shows its link only when it differs from the last link shown, so one console link is not repeated.
  let lastUrl: string | null = null;
  const urls = g.steps.map((s) => {
    const url = safeUrl(s.url);
    const show = url && url !== lastUrl ? url : null;
    if (url) lastUrl = url;
    return show;
  });
  // Group the steps into parts by stage; the steps are already in stage order.
  const parts: { stage: GuideStep["stage"]; first: number; steps: GuideStep[] }[] = [];
  g.steps.forEach((s, i) => {
    if (i === 0 || g.steps[i - 1].stage !== s.stage) parts.push({ stage: s.stage, first: i, steps: [] });
    parts[parts.length - 1].steps.push(s);
  });
  return (
    <div className="steps-acc">
      <StepHashOpener />
      {parts.map((p, k) => {
        // The agent writes each part's heading and time. Guides written before that fall back to code.
        const written = (g.parts ?? []).find((x) => x.stage === p.stage);
        const title = written ? `Part ${k + 1}: ${written.heading}` : partTitle(g, p.stage, k + 1);
        const time = written ? written.time : partTime(g, p.steps);
        return (
          <section key={p.stage} className="steps-part-group">
            <h3 className="steps-part-head">
              <span>{title}</span>
              {time && <span className="steps-part-time">{time}</span>}
            </h3>
            {p.steps.map((s, j) => (
              <StepRow key={j} g={g} s={s} n={p.first + j + 1} url={urls[p.first + j]} sources={sources[p.first + j]} walk={walks[p.first + j]} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Sources({ g, references }: { g: Guide; references: Reference[] }) {
  const urls = Array.from(new Set(references.map((r) => safeUrl(r.claim.sourceUrl)).filter((u): u is string => !!u)));
  return (
    <>
      <details className="sources-box">
        <summary>Sources ({urls.length})</summary>
        <ul className="sources">
          {urls.map((u) => (
            <li key={u}>
              <a href={u} target="_blank" rel="noreferrer">
                {u}
              </a>
            </li>
          ))}
        </ul>
      </details>
      <p className="muted small">
        <Link href={`/guides/${g.slug}/evidence`}>How the claims in this guide were checked</Link>
      </p>
    </>
  );
}

const SUPPORT_SHORT: Record<ComposioSupport, string> = {
  shared_app: "Shared app",
  own_app: "Own app",
  self_registers: "No app to make",
  api_key: "API key",
  other_login: "Other login",
  not_supported: "Not supported",
  other_route: "Other route",
  unknown: "Not checked",
};

/**
 * What the Conditional label beside Time says: which case takes how long. The first case is the one the sidebar
 * shows, so it always carries the sidebar's own value. Guides written before cases existed list their conditional
 * steps with each step's time instead.
 */
function timeCases(g: Guide): ConditionGroup[] {
  const groups = (["test", "launch"] as const).flatMap((k) => {
    const cases = g.timing?.[k].cases ?? [];
    if (cases.length < 2) return [];
    const shown = totalTimeParts(g.timing?.[k])?.value;
    return [{ title: `Ready to ${k} depends on your case`, lines: cases.map((c, i) => ({ value: i === 0 && shown ? shown : c.time, text: c.when })) }];
  });
  if (groups.length > 0) return groups;
  const steps = g.steps.filter((s) => s.condition && (s.owner === "provider" || s.time));
  if (steps.length === 0) return [];
  return [{ title: "Steps needed only in some cases", lines: steps.map((s) => ({ value: s.timeText, text: `${s.title}. ${s.condition!.replace(/\.$/, "")}.` })) }];
}

/** Time, difficulty and cost of a provider with no OAuth: a dash, with the reason on hover or focus (Aryan, 13 December 2026). */
const NOT_CALCULATED = "Not calculated: there is no OAuth method.";
function NotCalculated({ unknown = false }: { unknown?: boolean }) {
  // No page from the provider says whether it offers OAuth: the value is unknown, not "not calculated".
  if (unknown) return <span className="side-value">Unknown</span>;
  return (
    <span className="side-dash" tabIndex={0} aria-label={NOT_CALCULATED}>
      {"\u2013"}
      <span className="side-tip" aria-hidden="true">
        {NOT_CALCULATED}
      </span>
    </span>
  );
}

/** The left column: short facts a developer glances at while working through the steps. */
function Sidebar({ g, contactsShown, agentFoundShown }: { g: Guide; contactsShown: boolean; agentFoundShown: boolean }) {
  const noOauth = hasNoOauthSteps(g);
  const unknown = g.status === "oauth_unknown";
  const support = composioSupport(g.composio);
  const byCode = !!createByCodeOpened(g.walkthrough);
  // Guides with alternate methods show the section when there is a method; older guides when there is text or code's try.
  const methods = g.alternateMethods ? methodsView(g) : null;
  const hasMethods = methods ? methods.length > 0 : byCode || !!g.otherWays;
  return (
    <aside className="guide-side">
      <div className="side-block">
        <p className="side-label">
          {noOauth ? (
            <span className="side-link">
              <ClockIcon /> Time
            </span>
          ) : (
            <a className="side-link" href="#time">
              <ClockIcon /> Time
            </a>
          )}
          {!noOauth && <ConditionalMark groups={timeCases(g)} target="time" />}
        </p>
        <dl className="side-pairs">
          {(["test", "launch"] as const).map((k) => {
            const t = totalTimeParts(g.timing?.[k]);
            return (
              <Fragment key={k}>
                <dt>{k === "test" ? "Ready to test" : "Ready to launch"}</dt>
                <dd>
                  {noOauth ? <NotCalculated unknown={unknown} /> : t ? t.value : "Not yet researched"}
                  {!noOauth && t?.note && <span className="side-note">{t.note}</span>}
                </dd>
              </Fragment>
            );
          })}
        </dl>
      </div>
      <div className="side-block side-row">
        <span className="side-label">
          <DifficultyIcon /> Difficulty
        </span>
        {noOauth ? (
          <NotCalculated unknown={unknown} />
        ) : g.overallDifficulty ? (
          // Squares only; the level word shows in a tooltip on hover or focus, and to screen readers.
          <span className={`side-meter level-meter-${g.overallDifficulty.level}`} tabIndex={0} role="img" aria-label={`${LEVEL_TEXT[g.overallDifficulty.level]}. ${DIFFICULTY_SOURCE}`}>
            <Meter level={g.overallDifficulty.level} />
            <span className="side-tip" aria-hidden="true">
              {LEVEL_TEXT[g.overallDifficulty.level]}
              <span className="side-tip-note">{DIFFICULTY_SOURCE}</span>
            </span>
          </span>
        ) : (
          <span className="side-value">Not rated yet</span>
        )}
      </div>
      <div className="side-block side-row">
        <span className="side-label">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/composio-icon.svg" alt="" width={16} height={16} /> Composio
        </span>
        <a className="side-value" href={support === "other_route" ? "#other-ways" : "#composio"}>
          {SUPPORT_SHORT[support]}
        </a>
      </div>
      {agentFriendly(g) && <AgentFriendlyChip g={g} methods={methods} />}
      {mcpServerOnly(g) && <McpOnlyNote g={g} methods={methods} />}
      <div className="side-block">
        <p className="side-label">
          {noOauth ? (
            <span className="side-link">
              <DollarIcon /> Cost
            </span>
          ) : (
            <a className="side-link" href="#cost">
              <DollarIcon /> Cost
            </a>
          )}
          {!noOauth && <ConditionalMark groups={costCases(g.cost)} target="cost" />}
        </p>
        {noOauth ? (
          <p className="side-value">
            <NotCalculated unknown={unknown} />
          </p>
        ) : g.cost ? (
          <CostReceipt cost={g.cost} />
        ) : (
          <p className="side-value">Not yet researched</p>
        )}
      </div>
      <div className="side-block side-last">
        <p className="side-label">
          <ListIcon /> On this page
        </p>
        {noOauth ? (
          <ul className="side-list side-nav">
            <li>
              <a href="#summary">Summary</a>
            </li>
            <li>
              <a href="#composio">Composio</a>
            </li>
            {unknown && agentFoundShown && (
              <li>
                <a href="#agent-found">What our agent found</a>
              </li>
            )}
            {hasMethods && (
              <li>
                <a href="#alternate-methods">Alternate methods</a>
              </li>
            )}
            {unknown && (
              <li>
                <a href="#unknowns">What we could not find out</a>
              </li>
            )}
            {contactsShown && (
              <li>
                <a href="#contacts">Who to contact</a>
              </li>
            )}
          </ul>
        ) : (
        <ul className="side-list side-nav">
          <li>
            <a href="#overview">Overview</a>
          </li>
          <li>
            <a href="#composio">Composio</a>
          </li>
          <li>
            <a href="#prerequisites">Prerequisites</a>
          </li>
          <li>
            <a href="#steps">Steps</a>
          </li>
          {hasMethods && (
            <li>
              <a href="#alternate-methods">Alternate methods</a>
            </li>
          )}
          <li>
            <a href="#blockers">What can block you</a>
          </li>
          <li>
            <a href="#contacts">Who to contact</a>
          </li>
          <li>
            <a href="#unknowns">What we could not find out</a>
          </li>
        </ul>
        )}
        <SideNavCurrent />
      </div>
    </aside>
  );
}

/** What Composio offers for this provider: fixed wording per support type, a link to Composio's docs. */
/** Where on this page each walkthrough method is shown, for the agent-friendly chip's links. */
const METHOD_ANCHOR: Record<string, string> = { [PLAYERS.create_by_code]: "#create-by-code", [PLAYERS.primary]: "#steps", [PLAYERS.browser]: "#steps" };

/**
 * The anchor of a walkthrough method on this page. In guides with alternate methods, our code's try and any method
 * our agent tried are in the alternate method's box that holds them.
 */
function methodAnchor(name: string, methods: MethodView[] | null): string {
  if (methods) {
    // Names are matched as methodsView matches them (sameMethod), so a method the agent named a little differently still finds its box.
    const box = name === PLAYERS.create_by_code ? methods.find((m) => m.result.createByCode) : (methods.find((m) => m.name.toLowerCase() === name.toLowerCase()) ?? methods.find((m) => sameMethod(m.name, name)));
    if (box) return `#method-${box.id}`;
    // Code's request for the guide's own route: no box holds it; it shows on the step it did.
    if (name === PLAYERS.create_by_code) return "#steps";
  }
  return METHOD_ANCHOR[name] ?? (methods ? "#alternate-methods" : "#other-ways");
}

/**
 * The agent-friendly chip: hovering or focusing it lists the ways our agent got an OAuth app for the main API
 * (agentFriendlyWays); each, and the chip itself, goes to that way on this page (Aryan, 12 December 2026), not to the
 * evidence page. A code result shown inside a method's box takes that box's name.
 */
function AgentFriendlyChip({ g, methods }: { g: Guide; methods: MethodView[] | null }) {
  // Code's open registration is named for what it did, not for the method box it is shown in: that box may be named
  // after the MCP server even when the registration was at the main login server (Typeform, 14 December 2026).
  const ways = agentFriendlyWays(g).map((n) => {
    if (n !== PLAYERS.create_by_code) return { text: methodTitle(primaryName(n)), href: methodAnchor(primaryName(n), methods) };
    const box = methods?.find((x) => x.result?.createByCode);
    return { text: "Registered by our code, with no account", href: box ? methodAnchor(box.name, methods) : "#other-ways" };
  });
  return (
    <div className="side-block side-row af-wrap">
      <a className="side-agent-friendly" href={ways[0]?.href ?? "#steps"} aria-describedby="af-ways">
        <AgentVerifiedTag text="Agent-friendly" />
      </a>
      <div className="af-pop" id="af-ways" role="tooltip">
        <p className="af-title">How our agent got an OAuth app</p>
        <ul>
          {ways.map((w) => (
            <li key={w.text}>
              <a href={w.href}>{w.text}</a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * "MCP checked", apart from the badge (Aryan, 14 December 2026): the provider's MCP server gave our agent a client ID
 * with no account. That client works with the MCP server's tools, not with the main API the guide's steps set up, so it
 * does not earn the Agent-friendly badge. Wording chosen by Aryan: short chip, the tested fact on hover.
 */
function McpOnlyNote({ g, methods }: { g: Guide; methods: MethodView[] | null }) {
  const box = methods?.find((x) => x.result?.createByCode);
  return (
    <div className="side-block side-row af-wrap">
      <a className="side-mcp-only" href={box ? methodAnchor(box.name, methods) : "#other-ways"} aria-describedby="mcp-only-why">
        <span className="tag">MCP checked</span>
      </a>
      <div className="af-pop" id="mcp-only-why" role="tooltip">
        <p className="af-title">What we checked</p>
        <p className="af-text">{g.provider.name}&apos;s MCP server gives any app a client ID, with no account. Tested by our agent.</p>
      </div>
    </div>
  );
}

const SUPPORT_TEXT: Record<ComposioSupport, (p: string, t: string, login: string) => string> = {
  shared_app: (p) => `Composio has its own approved ${p} app. You can connect ${p} through it without doing any of these steps; your users then see Composio's name on the "Allow" screen. Follow this guide when you want your own app.`,
  own_app: (p) => `Composio connects ${p}, but has no shared app for it, so you register your own ${p} app with the steps below and add it to Composio.`,
  self_registers: (p, t) => `Composio connects ${p} through ${t}, which registers itself, so you do not need to make an app for it. The steps below register your own ${p} OAuth app; you connect it from your own code.`,
  api_key: (p) => `Composio connects ${p} with an API key, not OAuth: each user gives their own key. The steps below register your own ${p} OAuth app; you connect it from your own code.`,
  other_login: (p, t, login) => `Composio connects ${p} through ${t}, with ${login}. The steps below register your own ${p} OAuth app; you connect it from your own code.`,
  not_supported: (p) => `Composio cannot connect ${p} yet. The steps below still register your own ${p} app; you connect it from your own code.`,
  other_route: (p) => `Composio cannot connect ${p}'s OAuth app, but it has another toolkit for ${p}. See Alternate methods, below.`,
  unknown: (p) => `Composio's list of apps could not be read when this guide was written, so it is not known whether Composio connects ${p}.`,
};

/** Where a block page stopped our agent: said plainly, since a person in the site's own country may see it normally. */
const SITE_BLOCKED = (p: string) => `${p}'s site refused our automated browser. Many sites block automated browsers or visitors from other countries; a person in the site's own country may see it normally`;

/** For a provider with no OAuth there are no steps to point to: the sentence says only what Composio offers. */
const NO_OAUTH_SUPPORT_TEXT: Partial<Record<ComposioSupport, (p: string, t: string, login: string) => string>> = {
  own_app: (p) => `Composio connects ${p}, but has no shared app for it: it needs your own ${p} app.`,
  self_registers: (p, t) => `Composio connects ${p} through ${t}, which registers itself, so you do not need to make an app for it.`,
  api_key: (p) => `Composio connects ${p} with an API key: each user gives their own key.`,
  other_login: (p, t, login) => `Composio connects ${p} through ${t}, with ${login}.`,
  not_supported: (p) => `Composio cannot connect ${p} yet.`,
  other_route: (p) => `Composio has a toolkit for ${p}. See Alternate methods, below.`,
};

/** A proof number of the walkthrough, linking to its entry on the evidence page. */
const WalkRef = ({ slug, n }: { slug: string; n: number }) => (
  <sup className="ref">
    <a href={`/guides/${slug}/evidence#proof-${n}`} aria-label={`Proof ${n}`}>
      {n}
    </a>
  </sup>
);

/** "On 2026-12-10 our code created an app this way, and a person connected ...", from the saved person test. */
function personTestText(g: Guide): string | null {
  const pt = g.registration?.personTest;
  if (!pt?.text.trim()) return null;
  const t = pt.text.trim();
  return `On ${pt.date} our code created an app this way, and ${t.charAt(0).toLowerCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}`;
}

/** Another way to get an app: the provider creates one for software, with no account. Shown when our code did it. */
function CreateByCode({ g, n, frames }: { g: Guide; n: number | null; frames: PlayerFrame[] }) {
  const p = shortName(g);
  const tested = personTestText(g);
  // The method's one status, from methodStatuses(guide), on the right of its heading.
  const status = methodStatuses(g).find((x) => x.name === PLAYERS.create_by_code) ?? null;
  return (
    <>
      <div className="by-code-head" id="create-by-code">
        <h3>
          <MethodIcon method="create_by_code" size={24} />
          Create the app by code
          {!tested && n !== null && <WalkRef slug={g.slug} n={n} />}
        </h3>
        {status && <MethodStatusTag status={status} />}
      </div>
      <p>
        {p} lets software create an OAuth app with one request, with no account and no console. A person then connects their own {p} account to it, as with an app made in the
        console.
      </p>
      {tested && (
        <p className="by-code-tested muted">
          {tested}
          {n !== null && <WalkRef slug={g.slug} n={n} />}
        </p>
      )}
      {n !== null && frames.length > 0 && <WalkPlayer frames={frames} label="What our code got back" />}
    </>
  );
}

function ComposioBlock({ g, proof }: { g: Guide; proof: number }) {
  const p = shortName(g);
  const support = composioSupport(g.composio);
  // The OAuth toolkit's page, else the page of the toolkit the answer names (for example an MCP toolkit).
  const docs = safeUrl(g.composio.toolkitUrl) ?? safeUrl(g.composio.toolkit?.url ?? null);
  const docsName = g.composio.toolkitUrl ? p : (g.composio.toolkit?.name ?? p);
  return (
    <>
      <div className="composio-answer">
      <h2 id="composio" className="composio-heading">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/composio-icon.svg" alt="" width={22} height={22} /> Composio: {SUPPORT_SHORT[support]}
      </h2>
      <p>
        {((hasNoOauthSteps(g) && NO_OAUTH_SUPPORT_TEXT[support]) || SUPPORT_TEXT[support])(p, g.composio.toolkit?.name ?? p, loginWords(g.composio.toolkit?.auth ?? []))}
        <Ref n={proof} />
      </p>
      <p>
        <a href={docs ?? (g.composio.support ? TOOLKITS_PAGE_URL : MANAGED_AUTH_URL)} target="_blank" rel="noreferrer">
          {docs ? `Composio's ${docsName} docs` : g.composio.support ? "Composio's list of toolkits" : "Composio's list of supported apps"}
        </a>
      </p>
      </div>
    </>
  );
}

/**
 * The guide itself: the guide page's whole body (head, sidebar, sections), from a saved guide. The guide page renders
 * it as is; the run page renders it while the guide is being written, with `live` saying what each section shows.
 */
export default function GuideBody({ raw, live = null, head = null }: { raw: Guide; live?: LiveGuide | null; head?: ReactNode }) {
  const noOauth = hasNoOauthSteps(raw);
  const unknown = raw.status === "oauth_unknown";
  // Steps in page order (build, beta, launch), and every proof number in the text counted through the whole guide.
  const { guide: g, references, stepSources, blockerSources, methodSources, methodValueRefs, composio } = numberGuide(raw);
  const original = otherScriptName(g.input, g.provider.name);
  const items = references
    .filter((r) => r.inText)
    .map((r) => {
      const { text, sourceUrl, quote, check, correctionKind, extraQuote, evidence } = r.claim;
      // The page text around the quote is not shown, so it is not sent to the browser.
      return { n: r.n, claim: { text, sourceUrl, quote, check, correctionKind, extraQuote, evidence: { ...evidence, excerpt: null } }, details: r.details.map((d) => ({ label: d.label, text: d.claim.text })) };
    });

  // What our walkthrough agent saw, numbered after the guide's own proof numbers, as on the evidence page.
  const w = raw.walkthrough;
  // Each method's block on the evidence page has one proof number: the sign-up frames link to the primary method's block, the
  // create-by-code frames (and a step done by code) to the Create by code block.
  const blocks = methodBlocks(raw, Math.max(0, ...references.map((r) => r.n)) + 1);
  const signUpN = blockNumber(blocks, PLAYERS.primary);
  // The block that holds code's registration request: its own Create by code block, else the method it was sent for.
  const byCodeN = blockNumber(blocks, PLAYERS.create_by_code) ?? blocks.find((b) => b.code.length > 0)?.n ?? null;
  const done = new Map(agentVerifiedSteps(raw).map((d) => [d.step, d.how]));
  const order = displayOrder(raw.steps);
  const walks: (StepWalk | undefined)[] = g.steps.map(() => undefined);
  // The account step, when our agent created an account: what it did, with the sign-up's screenshots.
  const signedUp = w?.signUp?.outcome === "account_created" || w?.signUp?.outcome === "app_created";
  const account = signedUp ? accountStep(raw.steps) : null;
  if (account && done.has(account) && signUpN !== null) {
    const at = order.indexOf(raw.steps[account - 1]);
    if (at >= 0) walks[at] = { verified: true, did: done.get(account) ?? null, frames: signUpFrames(g.slug, w!, signUpN), stopped: null };
  }
  // Where our sign-up agent could not go on: it stopped there, with the reason.
  const su = w?.signUp;
  // Code records the step where it stopped the sign-up agent; older guides fall back to the account step.
  const blockedAt = su && (su.outcome === "needs_person" || su.outcome === "email_refused") ? (su.stoppedAtStep ?? accountStep(raw.steps)) : null;
  if (blockedAt) {
    const at = order.indexOf(raw.steps[blockedAt - 1]);
    const why = su!.outcome === "email_refused" ? "the site refused our test email address" : su!.stop ? (su!.stop.reason === "site_blocked" ? SITE_BLOCKED(shortName(g)) : `${shortName(g)} asked for ${PERSON_REASONS[su!.stop.reason].replace(/ \(.*\)$/, "")}`) : null;
    if (at >= 0 && why && !walks[at]?.verified) walks[at] = { verified: false, did: null, frames: [], stopped: why };
  }
  for (const s of w?.steps ?? []) {
    // Walkthrough step numbers count the saved guide's steps; the page shows them in display order.
    const at = order.indexOf(raw.steps[s.number - 1]);
    if (at < 0) continue;
    if (s.number === account) continue;
    if (done.has(s.number)) {
      // Done by code: show what the code did (the create-by-code result), not the page the browser saw.
      const byCode = w!.tries.find((t) => t.kind === "create_by_code");
      // The app registered by the sign-up agent shows the sign-up's screenshots; one made by code shows code's answer.
      const bySignUp = w!.signUp?.outcome === "app_created" && !(byCode && byCode.reached === "opened" && raw.registration?.result === "allowed" && !raw.registration.mcpOnly);
      const frames = bySignUp && signUpN !== null ? signUpFrames(g.slug, w!, signUpN) : byCodeN !== null && byCode ? walkFrames(g.slug, w!, byCode, byCodeN) : [];
      walks[at] = { verified: true, did: done.get(s.number) ?? null, frames, stopped: null };
    } else if (!blockedAt && s.number === w!.stoppedAtStep && STOP_REASON[s.reached]) {
      // Our agent stops once: when sign-up was blocked, that is where it stopped, not where the no-account browser did.
      walks[at] = { verified: false, did: null, frames: [], stopped: STOP_REASON[s.reached]!(shortName(g)) };
    }
  }
  // The real screen our agent saw at each step it reached; a step it never reached keeps the docs' images.
  for (const sh of w?.stepShots ?? []) {
    const at = order.indexOf(raw.steps[sh.step - 1]);
    if (at < 0 || !/^[st]\d+(-after)?\.jpg$/.test(sh.screenshot)) continue;
    const n = blockNumber(blocks, sh.method);
    const watch = n !== null && sh.atMs !== null ? `/guides/${g.slug}/evidence?at=${Math.round(sh.atMs)}#proof-${n}` : null;
    const shot = { src: `/api/walkthrough/${encodeURIComponent(g.slug)}/${sh.screenshot}`, watch };
    walks[at] = { ...(walks[at] ?? { verified: false, did: null, frames: [], stopped: null }), shot };
  }
  // What our agent found that a step gets wrong or leaves out: the report's differences (13 December 2026 on), else
  // the step lines it marked as differing from or adding to the guide.
  const empty = (): StepWalk => ({ verified: false, did: null, frames: [], stopped: null });
  const foundAt = (n: number | null, text: string) => {
    if (!n || !text.trim()) return;
    const at = order.indexOf(raw.steps[n - 1]);
    if (at < 0) return;
    const cur = walks[at] ?? empty();
    if (!(cur.found ?? []).includes(text.trim())) walks[at] = { ...cur, found: [...(cur.found ?? []), text.trim()] };
  };
  // A difference about an alternate method (its number above 1) is not about the guide's steps.
  if (w?.differences) for (const d of w.differences) if ((d.method ?? 1) === 1) foundAt(d.step, d.difference);
  else for (const s of w?.steps ?? []) if ((s.guide === "differs" || s.guide === "adds") && s.difference) foundAt(s.number, s.difference);
  // Where the primary method needed an account and could not go on: the agent's own sentence about that page.
  // Code's own stop (a phone field, a bot check) comes first: the agent's sentence is shown only when code stopped
  // nothing (the walkthrough chat's review, 13 December 2026: Xero's page asked for sign-in, code stopped on a phone field).
  const p = w?.primaryWithoutSigningIn;
  if (p && !p.finished && p.accountStep && p.pageNote?.trim() && !w?.signUp?.stop) {
    const at = order.indexOf(raw.steps[p.accountStep - 1]);
    if (at >= 0 && !walks[at]?.verified && !walks[at]?.stopped) walks[at] = { ...(walks[at] ?? empty()), stopped: null, stopNote: p.pageNote.trim().replace(/([^.!?])$/, "$1.") };
  }
  // What the agent found that belongs to no one step: shown once, under the steps, as notes on the whole guide.
  // A difference about an alternate method says which one: methods are numbered 1 (the guide's steps), then the
  // alternate methods in the guide's order.
  const methodName = (n: number) => (n === 1 ? "The guide's steps" : (raw.alternateMethods?.[n - 2]?.name ?? `Method ${n}`));
  const wideFound = (w?.differences ?? [])
    .filter((d) => (d.step === null || (d.method ?? 1) !== 1) && d.difference.trim())
    .map((d) => ((d.method ?? 1) !== 1 ? `${methodName(d.method!)}: ${d.difference.trim()}` : d.difference.trim()));
  // A guide whose OAuth answer is unknown has no steps: what the agent found goes under the summary, with the result of
  // each method it tried that the guide does not list (the listed ones show theirs in their own boxes).
  const listedMethods = new Set((raw.alternateMethods ?? []).map((m) => m.name));
  const agentFound = unknown ? [...wideFound, ...(w?.methodResults ?? []).filter((m) => !listedMethods.has(m.name) && m.status !== "not_tried" && m.reason.trim()).map((m) => (/^(?:main|primary)$/i.test(m.name) ? m.reason.trim() : `${m.name}: ${m.reason.trim()}`))] : [];
  // The step from which an account is needed: the agent's report says it (13 December 2026 on), else the guide's own.
  const accountAt = p?.accountStep ?? accountStep(raw.steps);
  if (accountAt) {
    const at = order.indexOf(raw.steps[accountAt - 1]);
    if (at >= 0) walks[at] = { ...(walks[at] ?? empty()), accountFor: shortName(g) };
  }
  const byCode = createByCodeOpened(w);
  // Alternate methods (guides from 12 December 2026 on): one box each, with its proof numbers and what was tried.
  const methods = g.alternateMethods ? methodsView(g) : null;
  const sourcesOf = new Map((g.alternateMethods ?? []).map((m, i) => [m.id, methodSources[i] ?? []]));
  // Each method's own time and cost, with its proof number; "Not published" when the sources give none.
  const valuesOf = new Map(
    (g.alternateMethods ?? []).flatMap((m, i) => {
      // Older guides have neither field: their boxes stay as they were.
      if (m.readyToTest === undefined && m.cost === undefined) return [];
      const refs = methodValueRefs[i];
      const proof = (n: number | null | undefined) => (n ? <Ref n={n} /> : null);
      return [
        [
          m.id,
          [
            { label: "Ready to test", value: m.readyToTest ? rangeText(m.readyToTest.range) : "Not published", proof: proof(refs?.readyToTest) },
            { label: "Cost", value: m.cost ? m.cost.value.replace(/==/g, "") : "Not published", proof: proof(refs?.cost) },
          ],
        ] as [string, { label: string; value: string; proof: ReactNode }[]],
      ];
    }),
  );

  const tested = personTestText(g);

  // On the run page, while the guide is written: only the steps written so far (by title), with their numbers and frames.
  const keep = live?.stepsWritten ? g.steps.map((s) => live.stepsWritten!.includes(s.title)) : null;
  const shownSteps = keep ? { ...g, steps: g.steps.filter((_, i) => keep[i]) } : g;
  const shownSources = keep ? stepSources.filter((_, i) => keep[i]) : stepSources;
  const shownWalks = keep ? walks.filter((_, i) => keep[i]) : walks;

  // The main route worked for our agent (code's check or its own report): an agent-friendly mark on the Steps heading.
  // Composio's contacts only where Composio connects the provider in some way; the section only when it lists someone.
  const composioShown = composioSupport(g.composio) !== "not_supported";
  const contactsShown = composioShown || g.contacts === null || (g.contacts ?? []).length > 0;
  const methodItems = (methods ?? []).map((m) => ({
    ...m,
    // With no walkthrough (never started: a guide with no OAuth, too little time left, or it failed), nobody tried
    // any method, so a box shows no chip rather than "Not tried" (Aryan, 14 December 2026). A result from our code stays.
    result: !raw.walkthrough && m.result.by === null ? null : m.result,
    sources: sourcesOf.get(m.id) ?? [],
    values: valuesOf.get(m.id),
    codeRef: !tested && byCodeN !== null ? <WalkRef slug={g.slug} n={byCodeN} /> : null,
    codeNote: tested ? (
      <p className="by-code-tested muted">
        {tested}
        {byCodeN !== null && <WalkRef slug={g.slug} n={byCodeN} />}
      </p>
    ) : null,
  }));
  // The Steps heading is marked agent-friendly only when the main route worked and no step says our agent stopped
  // (Aryan, 13 December 2026: a green heading over a yellow "Agent stopped" step contradicted itself).
  // The same rule gives a guide its gold star on the home page (mainMethodWorked).
  const mainWorked = mainMethodWorked(raw);
  return (
    <RefsProvider items={items} evidenceHref={`/guides/${g.slug}/evidence`}>
      {head ?? (
        <div className="guide-head">
          <Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={48} src={logoSrc(g)} />
          <h1>
            {g.provider.name}
            {original && <span className="rp-original"> {original}</span>}: OAuth app setup guide
          </h1>
          <AgentMenu slug={g.slug} />
        </div>
      )}

      <div className="guide-layout">
      <div className="guide-rail">
        <LiveSection live={live} id="facts" title="" rail>
          <Sidebar g={g} contactsShown={contactsShown} agentFoundShown={agentFound.length > 0} />
        </LiveSection>
      </div>
      <div className="guide-main">
      {g.status === "incomplete" && !live && (
        <div className="notice" role="alert">
          <strong>This guide is incomplete.</strong>
          {g.incompleteReason ?? "The research stopped early."} Some sections below may be empty or thin.
        </div>
      )}
      {/* A provider with no OAuth (Aryan, 13 December 2026): the summary, Composio, every other way to connect, and
          who to contact. No steps, blockers or open questions: there is no OAuth app to set up. */}
      {noOauth && (
        <>
          <section className="no-oauth-summary">
            {unknown ? (
              <>
                {/* No page from the provider says how outside apps get access (Aryan, 13 December 2026): say so, never "the steps below". */}
                <h2 id="summary">Could not find out whether {shortName(g)} offers OAuth</h2>
                <p>
                  We found no page from {shortName(g)} that says how outside apps get access, so there are no steps to follow. A person may need to ask {shortName(g)} directly.
                </p>
              </>
            ) : (
              <>
                <h2 id="summary">No OAuth app to register</h2>
                <p>
                  <RichText text={g.summary} />
                </p>
              </>
            )}
          </section>
          <ComposioBlock g={g} proof={composio} />
          {unknown && agentFound.length > 0 && (
            <div className="walk-found walk-found-wide">
              <p className="walk-found-h" id="agent-found">
                <OwnerIcon owner="agent" />
                What our agent found
              </p>
              {agentFound.map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </div>
          )}
          {methodItems.length > 0 && (
            <>
              <h2 id="alternate-methods">Alternate methods</h2>
              <MethodBoxes items={methodItems} />
            </>
          )}
        </>
      )}

      {!noOauth && (
        <>
          <LiveSection live={live} id="overview" title="Overview">
            <Overview g={g} />
          </LiveSection>
          <LiveSection live={live} id="composio" title="Composio">
            <ComposioBlock g={g} proof={composio} />
          </LiveSection>
          {(g.beforeYouStart ?? []).length > 0 && (
            <LiveSection live={live} id="prerequisites" title="Prerequisites">
              <h2 id="prerequisites">Prerequisites</h2>
              <p className="lead-in">Have these ready before step 1:</p>
              <ul className="checklist">
                {g.beforeYouStart.map((b) => (
                  <li key={b}>
                    <span>
                      <RichText text={b} />
                    </span>
                  </li>
                ))}
              </ul>
            </LiveSection>
          )}

          <LiveSection live={live} id="steps" title="Steps" partial={shownSteps.steps.length > 0}>
            <h2 id="steps" className="steps-heading">
              Steps
              {mainWorked && <AgentVerifiedTag text="Agent-friendly" />}
            </h2>
            <Steps g={shownSteps} sources={shownSources} walks={shownWalks} />
            {wideFound.length > 0 && (
              <div className="walk-found walk-found-wide">
                <p className="walk-found-h">
                  <OwnerIcon owner="agent" />
                  Our agent also found
                </p>
                {wideFound.map((t, i) => (
                  <p key={i}>{t}</p>
                ))}
              </div>
            )}
          </LiveSection>

          {/* One section for every way apart from the console (Aryan, 12 December 2026). */}
          {methods ? (
            methods.length > 0 && (
              <LiveSection live={live} id="otherWays" title="Alternate methods">
                <h2 id="alternate-methods">Alternate methods</h2>
                <MethodBoxes items={methodItems} />
              </LiveSection>
            )
          ) : ((byCode && w) || g.otherWays) && (
            <LiveSection live={live} id="otherWays" title="Alternate methods">
              <h2 id="alternate-methods">Alternate methods</h2>
              {/* The writer's text first, with no heading of its own (Aryan: only "Alternate methods"); creating the
                  app by code follows under its own small heading. */}
              {g.otherWays && (
                <div id="other-ways">
                  <Markdown text={g.otherWays} />
                </div>
              )}
              {byCode && w && <CreateByCode g={g} n={byCodeN} frames={byCodeN !== null ? walkFrames(g.slug, w, byCode, byCodeN) : []} />}
            </LiveSection>
          )}

          <LiveSection live={live} id="blockers" title="What can block you">
          <h2 id="blockers">What can block you</h2>
          {g.blockers.length === 0 && <p>No blockers were recorded.</p>}
          {g.blockers.map((b, i) => (
            <details key={i} className="blocker blocker-acc" id={`blocker-${i + 1}`}>
              <summary>
                <span className="step-chev" aria-hidden="true" />
                <h3>
                  <RichText text={b.whatYouSee} />
                </h3>
              </summary>
              <div className="blocker-body">
              <p>
                <span className="label">Why it happens:</span> <RichText text={b.why} />
              </p>
              <p>
                <span className="label">Fix:</span> <RichText text={b.fix} />
              </p>
              {b.workaround && (
                <p>
                  <span className="label">Workaround:</span> <RichText text={b.workaround} />
                </p>
              )}
              <RefLine numbers={blockerSources[i]} />
              </div>
            </details>
          ))}
          </LiveSection>
        </>
      )}

      {contactsShown && (
        <LiveSection live={live} id="contacts" title="Who to contact">
          <HelpContacts providerName={g.provider.name} providerLogo={<Logo slug={logoSlug(g.provider.name, g.slug)} name={g.provider.name} size={18} src={logoSrc(g)} />} providerContacts={providerHelpContacts(g.contacts)} composioToolkitUrl={g.composio.toolkitUrl ?? g.composio.toolkit?.url ?? null} composioShown={composioShown} />
        </LiveSection>
      )}

      {(!noOauth || unknown) && (
      <LiveSection live={live} id="unknowns" title="What we could not find out">
      <h2 id="unknowns">What we could not find out</h2>
      {g.couldNotVerify.length === 0 ? (
        <p>Nothing was listed as unverifiable.</p>
      ) : (
        <ul>
          {g.couldNotVerify.map((q, i) => (
            <li key={i}>
              <strong>{q.question}</strong>
              <br />
              Ask: {q.whoToAsk.replace(/\.+$/, "")}. Look: <RichText text={q.whereToLook.replace(/\.+$/, "")} />.
            </li>
          ))}
        </ul>
      )}
      </LiveSection>
      )}

      {/* A no-OAuth page with no other way to connect shows its summary and Composio only (Aryan, 13 December 2026). */}
      {!(noOauth && methodItems.length === 0) && (
        <LiveSection live={live} id="sources" title="Sources">
          <Sources g={g} references={references} />
        </LiveSection>
      )}
      </div>
      </div>
    </RefsProvider>
  );
}
