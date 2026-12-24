# agent-neuron-aidlc

A second opinion on a finished [AI-DLC](https://github.com/awslabs/aidlc-workflows)
Unit, before you answer its merge question. An
[agent-neuron](https://github.com/overfocus/agent-neuron) network runs the
project's check again, asks three different coders to review the exact commit, and
writes one report.

- **AI-DLC** guides one piece of work from an idea to production and keeps the
  evidence. A person approves each gate.
- **agent-neuron** holds the rules between programs: how many must agree, what may
  be spent, when work is stale. The rules are fields in one JSON file.

```mermaid
flowchart TD
    pub(["aidlc unit publish"]) --> out["check-out: the commit, its diff, its documents"]
    out --> check["check: your test command, run again"]
    check -->|passes| r0["review: claude"] & r1["review: codex"] & r2["review: opencode"]
    check -->|fails| report
    r0 & r1 & r2 --> tally["tally: waits for all three"]
    tally --> report["report"]
    report --> you{{"you, in AI-DLC: unit pin, then your answer"}}
```

> **Status: this has never run against a real AI-DLC project, or with real
> reviewers.** The engine, git and the signatures are real here. The Units are made
> with git the way AI-DLC's source does it, at commit `3f69474`, and the reviewers
> are made up. A teammate's answer has come from another machine: two Linux
> containers with only SSH between them. See [What I assumed](#what-i-assumed).

## It advises, and that is all

AI-DLC's gates need a person's message, and it records what arrived, not who typed
it. A program that sends a prompt counts as a person unless it says otherwise. So
this network:

- never runs an `aidlc` command, answers a gate or merges;
- only fetches from your repository, into a copy of its own;
- gives each reviewer files without a repository around them, and sets
  `AIDLC_UNATTENDED=1` for it.

The report names the commit. `aidlc unit pin` prints a `pinned_oid`: if the two
differ, the report is about something else.

## Try it, free

You need git, Node 22 and a Rust toolchain. No AI-DLC, model or account.

```sh
cargo install --git https://github.com/overfocus/agent-neuron --rev eab96177dca5df3e3fd209227939edb24dc3bdb5 --locked agent-neuron-engine-rs
npm run demo
```

A team publishes a Unit, then publishes a fix while the reviews are running. The
old reviews are stopped and one report comes out. There is nothing to
`npm install`. `npm run check` runs the tests.

## Use it

```sh
npm run review -- --from ../shop --check "npm ci && npm test"                  # every Unit published now
npm run review -- --from ../shop --check "npm test" --unit refunds             # one of them
npm run review -- --from ../shop --check "npm test" --commit refunds --base main
npm run watch  -- --from ../shop --check "npm test"                            # stays up; Ctrl-C ends it
```

`--from` is a path or a git address. AI-DLC has two ways for teams to build Units:

| How the Unit is merged | Use |
|---|---|
| Claim, publish, pin, gate, land (branches named `claim/<id>/<unit>`) | `review` or `watch`: published Units are found |
| On a branch of its own, by pull request (work with a remote) | `review --commit <branch>`: name it yourself |

`--check` runs in a shell on this computer, on code that nobody has merged yet, in
a folder of its own and not in a sandbox. Reports are written to `reports/`.

## Ask a teammate on another computer

Someone else can say whether they would merge it, without having the project. Add
`--grants` and `--asks` to `review` or `watch`:

```sh
npm run watch -- --from ../shop --check "npm test" --grants people.json --asks ~/shared/asks
```

Each report becomes a question in that folder, holding the commit, the check and
what each reviewer found. Your teammate opens it on their own computer and
chooses *I would merge it*, *Not yet* or *No*:

```sh
neuron-engine desk --asks ~/shared/asks --as dee --key ~/.ssh/approvals
```

Their SSH key signs the answer, and the engine checks it before taking it
([how](https://github.com/overfocus/agent-neuron/blob/main/docs/decisions/0040-approvals-across-machines.md)).
`people.json` says whose keys count:

```json
{"version": 0, "people": [{"id": "dee", "answers": ["teammate"], "keys": ["ssh-ed25519 AAAA..."]}]}
```

The folder can be any that both computers reach: synced, shared or copied. The
answer is written to `reports/<unit>-<commit>.decision.md`, with the signed files
beside it for anyone to check again. `npm run demo:signoff` shows it on one
computer, for free.

- **It is advice too.** Nothing is sent to AI-DLC. You still answer its gate.
- **The first answer counts.** One listed person decides for all of them.
- **A newer publish, or a released claim, withdraws the question** when `watch` sees it.
- **A question is open for a day.** `watch` can be stopped and started meanwhile: it
  is the same question, an answer that came in between is taken, and no review runs
  again. `review` has to stay up until the answer comes.
- **If a Unit is published again while `watch` is down**, the old question stays on
  your teammate's page until it expires. An answer to it is never taken.
- **The files are not encrypted.** Whoever can read the folder can read the findings.

The reviewers are in [`network/reviewers.json`](network/reviewers.json); point
`AIDLC_REVIEWERS` at another file to change them. There must be three. A reviewer
can also be any program: `{"by": "mine", "kind": "command", "command": ["./review.sh"]}`
reads the prompt on stdin and ends its answer with
`{"approve": true, "findings": []}`.

## The rules, and where they are

In [`network/review.network.json`](network/review.network.json), and the last one in
[`network/signoff.network.json`](network/signoff.network.json):

| Rule | Field |
|---|---|
| Three reviewers, side by side | `"count": 3` on `review` |
| No report before all three have voted | `"threshold": 3` on `tally` |
| One check and three reviews for each publish, at most | `budget` and `cost` |
| A newer publish replaces an older one | `replaces`, with the claim's name as its key |
| A teammate has a day to answer | `"human": true` and `timeout` on `teammate` |

Two approvals of three make the advice "merge"; that is in
[`network/stage.mjs`](network/stage.mjs). A failed check goes straight to the
report, so no review is paid for. A review that could not finish is a vote against,
with the reason.

**What to know**

- A newer publish stops the old reviews when its own check is done, not at once: in
  agent-neuron a signal replaces only what the same neuron sent before.
- Only claude and codex are held to reading. opencode is asked to, by its plan agent.
- Only claude has a spending cap (`maxUsd`, for each review).
- A project in a subfolder of its repository is not found by `watch`: the claim
  file is looked for at the top and in `aidlc/`.

## What I assumed

Read from AI-DLC's source, not observed:

1. A published claim is a commit whose `.aidlc-unit-claim.json` says `claimed` and
   has a `candidate_tree_oid`, and the tip of its branch is the commit `pin` records.
2. `base_oid` in that file is the commit to compare with.
3. A Unit's documents are under `aidlc/spaces/*/intents/*/construction/<unit>/`.

And of the reviewers: codex's flags are from its source; opencode's are from memory.

## License

MIT. AI-DLC is its authors', under MIT-0; nothing of it is copied here.
