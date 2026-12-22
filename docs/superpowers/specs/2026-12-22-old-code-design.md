# Old code: keep what nothing replaced, archive the rest

Status: approved and built 2026-12-22 (branch `chore/old-code`). Step 3 of the processing-stack cleanup, after the same-image check
and the widefield mosaic.

## Why

40 code files are not reached from any command in use today. The user wants the stack cleaned up, but does not want to
lose abilities in them that have not been explored yet, even when nothing current uses them. The git history and the
code show that 17 of the 40 hold such abilities or are still useful by hand. The other 23 were replaced, or were written
for one job that is done.

## Goals

- The 17 files stay where they are, and the notes say what each can do, how far it can be trusted, and what is missing.
- The 23 files leave the working tree, and any of them can be brought back with one command.
- Tuned settings that exist only in the 23 files are written down first.
- `SKILL.md`, `CLAUDE.md` and `README.md` describe today's way of working, with the AI-free way as a second one.

## Non-goals

- Bringing an old ability into `giga-run`. The list below is what to choose from later; each one gets its own design.
- Teaching the scripted process to take one colour master, such as the Seestar's.
- Repairing or finishing the kept code.
- Removing helper functions inside files in use, even if only old code calls them.
- The dated planning papers in the project root and in `docs/`, apart from one line at the top of six of them (below).

## Anti-goals (a failure even if it works)

- An ability or a tuned setting that is gone, or that nobody can find any more.
- Notes that promise a working AI-free process nobody has run.
- Any change to the images today's tools make.

## Approaches

| Approach | Trade-off |
|---|---|
| Archive all but 4 of the 40 files | Tidiest. The scripted process and the tuner leave the project, with abilities nothing replaced. |
| **Archive only what was replaced** | 17 unused files stay and need honest notes. Nothing unexplored is lost. |
| Keep everything | Nothing can be lost. One-off scripts and dead ends keep getting in the way. |

The first was my suggestion, withdrawn after the look into the history. The user picked the second on 2026-12-22.

## The 17 files that stay

| Files | What they are | What the notes will say |
|---|---|---|
| `scripts/run-pipeline.mjs` | The scripted process from February and March: linear masters to finished picture, without AI | The AI-free way. Needs separate R, G and B files, or L alone. State of the last trial (see Proof). |
| `agents/orchestrator.mjs`, `state-machine.mjs`, `dossier.mjs`, `agents/critics/` (2), `agents/doers/` (4) | The automatic tuner: tries settings, scores by measurement, keeps the best | Unfinished; not a way to make pictures. See below. |
| `agents/legacy/llm/engine.mjs` | Runs an agent on Claude, Gemini or Mistral with an API key | Kept for Gemini and Mistral. Its three packages are not installed, and its caller is archived. |
| `scripts/pi-tool.mjs`, `channel-permutation-test.mjs`, `clean-swap.mjs`, `calibrate-integrate.mjs`, `ghs-adaptive-smoke.mjs`, `agents/llm/rate-critique.mjs` | Tools started by hand | One line each on what they do. |

The editor's start page and `editor/default-config.json` drive the scripted process, so they stay too.

**The tuner has a bad record.** `AGENTIC_PIPELINE_REVIEW.md` says it was once run by mistake, "produced junk", and must
not be used. The code shows some reasons: no Hα, no star separation, no colour calibration, three of its eight scores
are fixed numbers, and its saturation step probably does nothing. It stays for its idea, tuning by measurement alone.

## The 23 files that go (6,655 lines)

| Files | Replaced by |
|---|---|
| `agents/legacy/llm/orchestrator.mjs` and its 8 prompts | `giga-run` |
| `pjsr/pixinsight-mcp-watcher-sm-legacy.js`, `pjsr/scpp.js` (empty) | `pjsr/pixinsight-mcp-watcher.js` |
| `scripts/process-rosetta.mjs`, `process-rosetta-v2.mjs` | `run-pipeline`, which grew out of them |
| `scripts/process-interactive.mjs` | `pi-tool`, `ping-watcher` |
| `scripts/relevel-legacy-universal.mjs` | Nothing: its one job is done, no entry is left to move |
| `scripts/research-bubble.mjs`, `research-debug.mjs` | Nothing: web searches for one Bubble Nebula picture |
| `scripts/spcc-props.mjs` | The `describe_process` tool |
| `scripts/test-spcc.mjs`, `test-spcc2.mjs` | Today's colour calibration, covered by the same-image check |
| `scripts/test-channel-swap.mjs` | `channel-permutation-test`, which takes any files; this one was fixed to M27 |
| `scripts/test-l-branch.mjs`, `test-ghs-l.mjs` | Trials on one M81/M82 file; their settings are written down first |

No test and no file in use imports any of them.

## Getting one back

The last commit that holds the files gets the tag `archive/old-code-2026-12-22`. Then:

```
git checkout archive/old-code-2026-12-22 -- scripts/test-l-branch.mjs
```

The tag stays on this Mac until the user asks for a push. The files also stay in the git history without the tag.

`docs/old-code.md` lists each archived file with its purpose, what replaced it, and this command.

## What is written down

A new reference file, `reference/scripted-pipeline.md` in the skill, takes three things.

**1. How the scripted process works.** The parts of `SKILL.md` that describe it (branches, order of steps, settings
format, tuning tables, iteration notes) move there word for word. `SKILL.md` then starts with today's two commands,
`seestar-stack` and `giga-run`, and links to it.

**2. Settings that exist only in the archived files.** Each is labelled with its source and "not tried since".

| Source | Kept |
|---|---|
| `test-l-branch` | The seven luminance recipes, first of all "user manual": stretch to 0.12, then HDRMT with 6 layers, 1 inverted iteration, no mask |
| `test-ghs-l` | Strength and protection points of the three-pass GHS stretch (D 2.5 / 1.5 / 0.8) |
| `process-rosetta-v2` | Stretch, star, Hα and background settings of the February Rosette |
| First AI version | Lifting faint dust through an inverted mask, with its curve; brighter luminance stretch (0.25 to 0.30) for faint dust; the saturation ladder; Hα strengths; "push until it looks artificial, then go back one step" |

Its star shrinking by threshold is not kept as advice: the project rules forbid it, because it leaves artefacts.

**3. Abilities nothing replaced**, each with the place in the code and what is missing:

| Ability | Where | Today |
|---|---|---|
| Whole run without AI, a preview per step, restart from any step | `run-pipeline` | Preparation alone can run without AI (`--prep-only`) |
| Tuning by measurement alone | the tuner | The recipe tournament compares recipes, but a model judges |
| Two-stretch blend: gentle for the galaxy, strong for faint dust | `l_stretch`, method `hdr` | Only the nucleus is protected this way |
| Hα fine structure added to all colours | `ha_inject`, `detailLayer` | Missing |
| Trying two gradient methods, keeping the more even result | `gc`, method `auto` | Preparation uses GradientCorrection; only an agent can try the other |
| Luminance-only pictures | `run-pipeline` with only `L` | Recognised, but preparation expects colour |
| Gemini or Mistral as the model | `engine.mjs` | Missing |
| Blue arms and pink regions boosted by hue | `hue_boost` | For narrowband only: free hue changes twisted M74's colours |
| Faint outer shell from two subtracted masks | `veil_enhance` | Other tools and methods, for some kinds of picture |
| OIII shifted from blue to teal through its own mask | `oiii_enhance` | No direct match |

## Other corrections

- `CLAUDE.md`: `giga-run` as the main process, `run-pipeline` as the AI-free one, paths that exist on this Mac.
- `README.md`: the note at the top, the flags section and the file list.
- `pjsr-gotchas.md` (four places), `SKILL.md` (one) and a comment in the watcher name archived files: they point to
  `docs/old-code.md` instead. The watcher's code does not change.
- One line at the top of `docs/roadmap.md`, `recipes-catalog.md`, `processes.md`, `pjsr-reference.md`, `dev-setup.md`
  and `architecture-review-request.md`: written in February or March 2026, with a link to the current notes.

## Proof

| Check | Passes when |
|---|---|
| Trial of `run-pipeline` on the M33 Seestar master, split into R, G and B, everything in a scratch folder, no tokens | It reaches a finished picture, and a restart from `stretch` works |
| Every archived file compared with its copy under the tag | All 23 identical |
| Search for the archived names in code, tests and notes | Only `docs/old-code.md`, `scripted-pipeline.md` and dated papers name them |
| Every paragraph taken out of `SKILL.md` | Found again in `scripted-pipeline.md` |
| `npm test` before and after | Same tests, none fails |
| Same-image check after the removal | All items same, as today (384 same, 10 without a reference) |

The trial comes first, because the notes depend on it. `run-pipeline` has left no trace of a run on this Mac, so it may
stop on today's PixInsight. If it does, the notes say where and why, and the user decides whether to repair it. It is
kept either way.

The trial needs a PixInsight of its own: it closes every open image, so it starts only if PixInsight is not running.

## Risks

- **Later updates from the original project.** If it changes an archived file, the merge reports a conflict. The answer
  is to keep the removal, and `docs/old-code.md` says so.
- **Notes that move.** Someone used to `SKILL.md` finds the old sections gone. The link at the top leads to them.

## Order of work

Own branch `chore/old-code`, not merged or pushed without the user's word: trial, notes and settings, tag, removal,
corrections, checks.

## Results (2026-12-22)

| Check | Result |
|---|---|
| Trial of `run-pipeline` on M33 | Finished picture in 82 s; restart from `stretch` in 42 s, every pixel the same |
| More trials: luminance alone; luminance with `hdr`, `hue_boost`, `veil_enhance`, `oiii_enhance`; Rosette with Hα | All finished |
| Archived files against the tag | 23 of 23 identical; the restore command works in a fresh copy of the project |
| Archived names elsewhere | None left outside the allowed files |
| Lines taken out of `SKILL.md` | All found again, except four that were reworded on purpose |
| Numbers copied from archived files | 97 checked against their source by a script, all agree |
| Imports of the remaining files | All resolve, except the three packages of `engine.mjs` that are known to be missing |
| `npm test` | 995 tests, 993 passed, 2 skipped, none failed; the same as before |
| Same-image check | 384 items the same, none different, 10 without a reference (the IC1805 stars, as before) |

The trial found faults in `run-pipeline` that were not repaired: it does not create its preview folder, stops when steps
are on for files that are missing, always calibrates colour for one filter set and sensor, and its ABE step fails. With
default settings M33 came out with a burnt-out core and a purple sky. `reference/scripted-pipeline.md` says all of this.
