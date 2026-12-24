# agent-neuron-aidlc

An agent-neuron network that gives a finished AI-DLC Unit a second opinion. Read
[README.md](README.md) first.

- Run `npm run check` before you finish. It needs `neuron-engine` and git, and no
  AI-DLC, no model and no money: the tests publish Units with git and make up the
  reviewers.
- **It advises.** It never runs `aidlc`, never answers a gate, never merges, and
  never writes to the repository it reads. Keep `AIDLC_UNATTENDED=1` on every
  reviewer: without it AI-DLC takes a program's prompt for a person's word.
- Everything about AI-DLC stays in `network/claims.mjs`. When you move the commit
  in `AIDLC`, read its `core/tools/aidlc-unit.ts` and `aidlc-unit-holders.ts` again.
- A change to a route changes the network file, `stage.mjs` and its test together.
- **A teammate's answer is advice as well.** It is written beside the report and goes
  nowhere else. The shared folder is not trusted: what was decided comes from the
  engine's own output (`lib/signoff.mjs`), never from a file in the folder.
- Use made-up data in tests and examples.
