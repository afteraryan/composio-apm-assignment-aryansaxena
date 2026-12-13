# How to write and change the agents' prompts

Read this before you write or change any prompt in this project: an agent's instructions, a check's instructions, or a field description in an answer format. It sums up what was learned while fixing the guide writer and its checks (December 2026), when vague and contradictory prompts made a cheap model mark one correct claim in three as wrong.

## Where the prompts are

| Agent or step | Model | File |
|---|---|---|
| Searchers (find evidence, record findings) | Sonnet (`SEARCH_MODEL`) | `lib/agent/searcher.ts` |
| Writer: the research prompt's format rules plus its own source rules | Sonnet | `lib/agent/prompt.ts`, `lib/agent/writer.ts` |
| Writer's answer format and field notes | | `lib/guide/schema.ts` (`AgentGuideSchema`; descriptions become field notes) |
| Second check (does a quote prove a claim) | Sonnet | `lib/agent/checker.ts` (`checkerSystem`) |
| Correction step and the page search | Haiku | `lib/agent/correct.ts` |
| Text check (do the claims prove the guide's sentences) | Haiku | `lib/agent/text-check.ts` |
| Answer check | Haiku | `lib/agent/answers.ts` |
| Triage (is the input a real provider, a misspelling, or not found; up to 2 web searches) | Haiku | `lib/agent/triage.ts` (`SYSTEM`; try it with `scripts/try-triage.ts`) |
| Walkthrough agent (tries every method of a finished guide in a browser) | Sonnet (`SIGNUP_MODEL`) | Built from several files: see `docs/WALKTHROUGH-PROMPT.md`, printed by `scripts/print-walkthrough-prompt.ts` |

## Find the cause before you change anything

1. **Read what the agent really wrote.** Every run saves the agent's messages in `data/runs/<runId>.transcript.jsonl` and the searcher's findings in `data/runs/<runId>.findings.json`. Find the exact answer, quote or verdict that went wrong.
2. **Find who made the mistake.** A wrong claim may come from the searcher, the writer, the second check, the correction step or the text check. Fix the step that made it, not the one that noticed it.
3. **Count how often it happens** across several guides before deciding it is worth fixing. One bad case in 450 claims is not a reason to add a rule.
4. **Read the prompt as the agent reads it**, with the whole text in front of you, and name the sentence that caused the behaviour: a rule that is vague, buried, missing, or in conflict with another rule.

## Rules for the prompt text

1. **State each rule once, in the one place it belongs.** Never repeat a rule in another section, in a field description or in a reminder to stress it. If a rule has no home section, create one.
2. **Change the sentence that caused the problem.** Prefer editing an existing sentence over adding a new one. Make the smallest change that removes the cause. Do not overfix.
3. **No contradictions.** Before you add or change a rule, check it against every other rule in the same prompt. Two rules that judge the same case differently will be resolved badly by the model. Examples of conflicts that caused real errors: "judge the quote alone" next to "use the passage to find conditions"; "a claim that says less is supported" next to "a claim more general than the quote is partly supported".
4. **The same concept means the same thing in every prompt.** When one agent is told to do something (for example, prove an absence by quoting a complete list), the agent that checks its work must judge it by the same rule.
5. **No examples.** Write the rule so it is clear on its own. An example teaches the model the example, not the rule, and an example taken from a case you are fixing makes any test on that case worthless.
6. **Give the agent the context it needs to judge**, for example the provider the guide is about and who reads the guide. A rule like "a condition that applies to this guide's readers" cannot work if the agent does not know who the readers are.
7. **Structure the prompt in this order:** what the task is for and who reads the result; how to read or do the work; the possible outcomes, defined so that each case fits exactly one; then the rules for each output field.
8. **Define outcomes that do not overlap.** Every possible case must fall into exactly one verdict or label.
9. **Plain, literal words.** No em dashes. Headings say what the section says.
10. **Separate instructions from data in each section.** First the instructions, then the data, introduced by a plain line such as "These are the methods." The instructions only tell the agent how to read and use the data. Data (a guide's steps, a method's description) never carries instructions of its own.
11. **Say what to do when the data is empty or unusual.** An empty list is written as "none" (for example "Alternate methods: none"), and the instructions say what to do then, and in every other edge case the data can have.

## Rules for the answer format

1. **Put the reasoning field before the decision field**, so the model decides after it has reasoned (for example `reason` before `verdict`).
2. **Put the longest part of the answer last**, and keep each list close to the text that refers to it. The writer once left its shared proof list empty because it came after 20,000 characters of steps; giving each section its own list and writing the steps last fixed it.
3. **A field description does not repeat a rule from the prompt.** It says what the field holds, or points to the rule ("as the instructions say").
4. **Keep the format small enough for the Windows command line** (the writer's schema must stay well under 32,000 characters; see `AGENT_SCHEMA` in `lib/agent/research.ts`).

## Code checks and send-backs

1. **Fix the prompt first.** A send-back (a hook that rejects an answer and makes the agent rewrite it) costs about a minute and hides the real cause.
2. **Use code only for what code can judge objectively:** a quote is on the page, a number or name in a claim appears in its quote, a date is in its quote. Never use word matching to judge meaning ("is this a fact?", "does this mean the same?"); that is a patch that misses the next wording.
3. **Use a model for meaning**, and a stronger model for any decision that destroys something, such as removing a claim from a guide.

## Choosing the model

1. **Tell a vague prompt from a weak model** by running the same prompt on a stronger model. If the stronger model gets it right, the prompt was probably ambiguous and the weaker one resolved it badly.
2. **Measure speed, do not assume it.** On the second check, Sonnet answered about three times faster than Haiku on the same items.
3. **Record the reason for a model choice** in a comment next to the constant that sets it.

## How to measure a change

1. **Measure before and after on the same items**, with only the prompt changed. Scripts that do this without saving anything: `scripts/try-text-check.ts`, `scripts/try-contradicted.ts`.
2. **Have a stronger, independent model judge the results** (an Opus subagent given the records and the rules, not your conclusion). Count both errors: too strict (a correct claim marked down) and too lenient (an unproven claim passed).
3. **Then test on fresh items** from guides the change was not written from. A result on the items you fixed proves little.
4. **Report cost and time** for the measurement and for the change in a real run.
5. **Ask Aryan before any run that costs money** (a guide run or model calls), and run several local guides through one process (the local web app), not several `npm run guide` commands at once: those clash on the spend file.
