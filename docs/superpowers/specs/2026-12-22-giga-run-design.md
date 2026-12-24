# giga-run: one way of working, and a finish without AI

Status: waiting for approval (branch `feat/giga-run-simplify`). Step 4 of the processing-stack cleanup, after the
same-image check, the widefield mosaic and the old code.

## Why

`giga-run` grew one lesson at a time. The result works, but:

- **It has two ways of deciding.** In the older one ("gates") the agent must satisfy measured limits. In the newer one
  ("tournament") the image is stretched several ways, a critic compares the pictures side by side, and the user picks
  from three. Every finished run since 11 December used the tournament, yet the older way is the default.
- **The agent's instructions contradict themselves.** They are 35,000 to 48,000 characters long. For M33 they said that
  the last noise reduction is mandatory at 0.30 and also at most 0.15; and that faint dust must be "dramatic" and also
  that restraint wins. (Corrected on 22 December: they do not ask for old best pictures that no longer exist. The code
  leaves those out already.)
- **The agent never hears the user's taste.** `taste.md` and the notes on earlier picks go only to the critic.
- **There is no way to a picture without tokens.** Even `--prep-only` uses the gradient agent and the critic.
- **Two files are too big to work on safely:** `tools.mjs` (6,423 lines) and `giga-run.mjs` (1,113 lines, 890 of them
  in one function).

"AI" in this document means the language models that cost tokens. The local networks of RC-Astro and GraXpert are tools
like any other and run in every case.

## What was tried for this design (no tokens used)

**The preparation runs without AI today.** With plain gradient correction and every comparison answered "tie", M33,
the Rosette in colour and the Rosette in HOO each took about two minutes.

**Those pictures are not finished.** They are only stretched: two of M33's are dark, one has a grey sky.

**The agent's finishing steps are nearly the same every time.** In the runs behind the user's picks they were: set the
sky level, one detail step for the kind of object, colour, one noise reduction, stars. Run as a fixed list, they take
10 to 35 seconds per picture. Next to the pictures the user kept:

| Target | Fixed steps against the kept picture |
|---|---|
| M33 | Very close on the fixed GHS stretch (`ghs-fixed`). Too dim on the others. |
| Rosette, colour | Close on the GHS stretch measured for faint light (`ghs-faint`), with a darker sky. `ghs-fixed` is far bolder, the plain stretch (`seti`) dim, and `ghs-body` came out much too dark. |
| Rosette, HOO | Not good yet. Red too hard, sky too black; softer versions are usable but redder than the kept one. |

## Goals

- The tournament is the default. The older way stays, by setting `"decisionMode": "gates"`.
- The tournament agent gets new, short instructions without contradictions, and knows the user's taste.
- `giga-run --no-ai` goes from masters to finished pictures without a single AI call, and the user picks.
- The known faults are repaired.
- The two big files are divided by subject, with the same images as before.

## Non-goals

- Removing tools, flags or the older way. All 118 tools stay.
- Giving the agent the newer finishing steps (white cores, green cast and so on). They stay separate commands.
- Fewer comparisons by the critic, although it uses about three quarters of a run's new tokens (250,000 of 340,000, not
  counting text that is read again from the cache). The two test runs will show whether that is worth a design of its own.
- New instructions for steering or for warm starts (`--base-run`). Both keep the old instructions. (Done on 2026-12-24: `prompts/touch-up-agent.mjs`, see SKILL.md.)
- Fixed steps for every kind of object. See the table in part 2.

## Anti-goals (a failure even if it works)

- Pictures the user likes less than the ones already kept.
- A `--no-ai` run that quietly uses AI, or that calls a merely stretched picture finished.
- An ability that is gone, or a rule from a past mistake that was dropped without anyone noticing.
- A test run that deletes the user's earlier runs.

## Approaches

| Approach | Trade-off |
|---|---|
| **One way** | Tournament by default, new instructions, a finish without AI, all repairs. The agent will behave differently, so it needs two paid test runs. |
| Repair only | Cheapest and safest. Two ways and the contradicting instructions stay. |
| Without tokens first | Only the `--no-ai` finish and the repairs. The paid way stays as it is. |

The user picked the first on 2026-12-22.

## Part 1: the default

- No `decisionMode` in a config now means tournament. 59 of the 67 configs in `~/AstroWork` have none, so a rerun of one
  of them works the new way. `--decision-mode gates` or `tournament` on the command line wins over the config.
- Cases the tournament cannot do use the older way and say so in one line: a warm start, and a starless picture from
  colour data. This includes steers by the agent, which are warm starts. The same goes for `--core-specialist` and
  `--post-pass-only`, unless the config asks for the tournament by name; then they stop with an error, as today.
- **The star layer never holds a contest.** For an HOO picture the RGB stars are prepared by a `giga-run` of their own.
  With the new starter configs that run would let the critic judge recipes nobody looks at. It now runs with
  `--decision-mode gates`.

## Part 2: fixed finishing steps

A new file holds one list of steps per kind of object: tool, settings, order. The settings come from the runs the user
picked. The steps call the same tools the agent uses.

| Kind | Steps | Taken from |
|---|---|---|
| Galaxy | Galaxy recipe, sky to 0.095, noise 0.30, soft highlights, stars at 0.85 | M33, 11 Dec |
| Emission nebula in colour | Sky to 0.095, darker toe, shell detail, saturation, noise 0.25, stars at 0.9 | Rosette 18 Dec, IC1805 16 Dec |
| HOO | Palette rebuilt from the channels, curve, shell detail, noise 0.30, neutral sky, smooth colour, RGB stars | Rosette 18 Dec; still to be tuned |
| Everything else | None yet: stretch, noise reduction and stars, labelled "stretched only" | |

"Sky to 0.095" is computed from the measured sky, not a fixed curve, because every stretch leaves a different sky.
These three are the kinds with a picked picture to take steps from. A supernova remnant such as the Veil has none yet; its
list can be added after the first picture the user picks.

Each list also names the stretch that comes first, because the class default does not fit: for the Rosette in colour it is
`seti`, the dimmest one. Galaxies start with `ghs-fixed`, nebulae in colour with `ghs-faint`, HOO with `seti`. If that stretch
is missing in a run, `ghs-fixed` comes first, and after it whatever there is.

The list has three uses:

1. `--no-ai` finishes every stretch with it.
2. The agent's instructions show it as the starting point, so the two cannot disagree.
3. In a paid run it makes picture B (see part 4).

## Part 3: `giga-run --no-ai`

```
node agents/llm/giga-run.mjs --config <config.json> --no-ai
```

1. **Preparation.** If an agent has already corrected the gradient of these same masters, that saved result is used.
   Otherwise the edge-glow check and plain gradient correction do it. That plain result is not stored as an agent's, or a
   later paid run would skip its gradient agent.
2. **Stretches.** All recipes, which gives four or five pictures. Nobody ranks them. A picture whose sky ends far from the
   target is still shown, with that in its label.
3. **Finish.** The fixed steps on each, stars last. The preparation now saves the untouched star layer to the run folder,
   because every picture needs a fresh one.
4. **One bolder picture** (added 2026-12-23, see "Raising the bar"): A with the bolder curve, always the last one.
5. **Choice.** The pictures appear on the `/finalists` page as A, B, C and so on, the stretch named by the list first. A is
   also exported as `<target>_giga` straight away. Picking another replaces it.

Rules:

- With `--no-ai`, both places that can start AI refuse to. A forgotten path then fails loudly.
- For HOO the switch is passed on to the star layer's preparation.
- It is refused together with switches that need an agent (`--resume-agent`, `--base-run`, `--steer-out`,
  `--core-specialist`, `--post-pass-only`), and for a starless picture from colour data, which has no recipes.
- If a fixed step fails, that picture is still shown, with the failed step in its label.
- If no recipe works, the plain stretch is finished and shown alone.
- Such a run is not entered in the ledger, which compares agents. A pick is recorded, since it says something about taste.
- Start-up keeps the newest three runs. Runs with and without AI are now counted separately, so a free run never pushes
  out a paid one.
- The page copes with a run that has no critic: no star, no "critic picked". Where a picture is only stretched, the
  preparation's own copy of it is not shown a second time.
- The run folder holds what steering needs, so the user can carry on from any picture. Steering in words uses AI (a small
  model reads the words, and larger wishes go to the agent). The page says so for these runs.

## Part 4: the tournament agent

**New instructions in a file of their own**, used only by the tournament. The old file stays as it is for the older way,
steers and warm starts, minus its tournament sections. At most 12,000 characters for every kind of object,
not counting the user's own words:

1. **The task.** What the preparation did, which recipe won and why. Beat the quick finish. The user picks from three.
2. **The user's taste.** `taste.md` and the same notes on earlier picks that the critic gets.
3. **The fixed steps** for this kind of object. Start there, try at most two versions of a step that matters, and leave
   the list where the picture needs it.
4. **Limits.** Only the measured limits that can block, from the one table in the code. The rest in one line, as advice.
5. **Working rules** the tools do not enforce: stars and object apart, stars last, save before finishing, never stop to ask.
6. **Notes for this kind of object** and this data (Hα, palette, faint dust, bright core): only the block that applies.
7. **Ending.** Compare, finish, name the flaws. The real number of turns.

**How the contradictions are settled:**

| Subject | Now |
|---|---|
| Last noise reduction | Once, with the value from the fixed steps, before the stars |
| Star brightness, saturation | Whatever the limits table says; no second number in the text |
| Faint dust | Only if the profile or the user asks for it; visible but quiet |
| Weak or extreme trial versions | At most two versions of a step, both meant seriously |
| Soft highlights | As a curve, since the agent has no free PixelMath |
| Old best pictures | Not mentioned. The older way names only those whose file still exists, as it already does |
| Tools the agent does not have | Tool names come from the agent's own list |

**Every old rule is accounted for.** While writing, I list each rule of the old instructions with where it went: kept,
enforced by a tool anyway, or dropped and why. The list goes in the Results section of this document.

**It starts working at once.** The agent begins in a "look only" state, where four of its six refused curves came from.
In the tournament the preparation has already looked, so it begins in the working state.

**Picture B changes.** Today B is the runner-up stretch without finishing, and the user has never picked it. B becomes the
winning stretch with the fixed steps. Then every paid run shows what the agent adds to what is free. The runner-up stays
on the page among the preparation's pictures. Where there are no fixed steps, B stays as it is. The critic's check when the
agent finishes still compares with the quick finish, so the bar for the agent does not move.

## Part 5: repairs

| Fault | Repair |
|---|---|
| Colour calibration by the agent reads one shared file in `/tmp`, so a resumed run can get another camera's curves | The curves are kept in the run's own folder |
| Two background tools refuse the Seestar's masters as "already stretched" (level above 0.02) | Also ask how much the image varies. Measured on 102 images above 0.02: at most 0.8 % of the level when linear, at least 5 % when stretched. The line goes at 2 % |
| Aligning a colour image leaves it under the wrong name | The aligned image gets the target's name, colour or not |
| Adding RGB stars works only from the project folder | Works from any folder |
| 17 settings in the profiles are read by nothing | Taken out, and listed with their values in `docs/old-code.md` |
| Out-of-date comments in `giga-run.mjs` | Corrected |

`run_lhe` always refuses on purpose and points to `multi_scale_enhance`, which does the same job with masks. It stays, but the
tournament agent is no longer offered it.

## Part 6: dividing the big files

- `tools.mjs` keeps the list of tools and who may use them. The tools move into `agents/llm/tools/`, one file per
  subject. The finishing limits (840 lines) get their own file. The order, names and descriptions of the tools stay
  exactly the same, because the agent reads them. Other files keep importing from `tools.mjs`.
- `giga-run.mjs` keeps the sequence of a run. Its parts move into `agents/llm/run/`: options, gradient, first message,
  agent, final picture, closing.
- Moves and changes never share a commit.

## Proof

| Claim | Proof |
|---|---|
| `giga-run` itself still works after the split | **A rehearsal, built first.** A stand-in for the AI replays M33's recorded steps and verdicts through the real `giga-run`, from master to export. Same images before and after. No tokens, a few minutes. It becomes a case of the same-image check, separate from the quick ones |
| The tools are unchanged | List of all 118 names, descriptions and their order identical; same-image check with 0 different; `npm test` |
| The instructions are sound | A test for every kind of object and data: the length, only tools the agent has, no empty values, one value per limit |
| `--no-ai` uses no AI | M33 and both Rosettes run with a stand-in that reports any call |
| `--no-ai` pictures are good enough | The user looks at them next to the kept ones |
| Repairs | A test each that fails first. Calibration, background tools and alignment also once in PixInsight |
| The new agent is at least as good | Two paid runs, M33 and the Rosette in colour, **each only after a separate yes**. Side by side with the kept pictures; the user decides. Turns and tokens are compared too |

The paid runs write to new folders and are told to delete no older run.

The four saved "settings" texts in the same-image check will change, because the 17 unused settings leave the profiles.
They are accepted with that reason. The images must not change.

## Risks

- **The new agent makes worse pictures.** Default and instructions are separate commits. If the user prefers the old
  pictures, the tournament goes back to its old instructions, and everything else stays.
- **Two runs prove little.** The agent never works exactly the same way twice. They can show a clear step back, not a
  small one. The B picture keeps the comparison going in every later run.
- **The fixed steps fit three pictures and fail on the next.** They are honest starting points, not laws. The user sees
  every stretch and can steer.
- **HOO may not get good without AI.** Then it is labelled "stretched only" as well, and the design says so in its results.

## Order of work

Two halves, each with its own plan and its own question about merging.

**First half, no tokens:** rehearsal, repairs, dividing the files, fixed steps, `--no-ai`, page. Then the user looks at the
pictures.

**Second half:** new instructions, new default, picture B, rehearsal again, then the two paid runs.

The notes (`SKILL.md`, `CLAUDE.md`, `README.md`) follow in each half.

## Calls I made, to check while reading

1. `--no-ai` finishes the pictures with fixed steps. I had announced the plain recipe pictures; the trial showed they are
   not good enough.
2. Picture B becomes the fixed finish instead of the unfinished runner-up.
3. The agent gets to read the user's taste.
4. Older configs change to the tournament when rerun.
5. The first half can be merged before the second is built.

## Results of the first half (2026-12-22)

**The command works.** Three targets went through the real `giga-run --no-ai`, each from its stacked master(s) to the export:

| Target | Pictures | Time | A, next to the picture the user kept |
|---|---|---|---|
| M33 (Seestar, colour) | 4 | 4 min | very close, colours a little softer, less grain |
| Rosette, colour | 5 | 3 min | very close, more contrast, slightly more orange |
| Rosette, HOO with RGB stars | 4 | 4 min | very close, a little more orange |

No AI was called, no step failed, no window was left open. The pictures and a comparison page are in
`~/AstroWork/no-ai-trial-2026-12-22/`.

**HOO is good enough to keep its own list.** The kept picture owes its orange to Hα in the green channel, which none of the
stretches has. One new fixed step mixes 30 % of it in. That took two of the six rounds allowed.

**What the other stretches are worth.** For M33 only `ghs-fixed` is good; the other three stay pale. For the Rosette in colour
`ghs-body` ends white. It is still shown, last, and labelled "largely burnt out".

**Found on the way**

- While the Mac's screen is locked, macOS slows PixInsight down 5 to 8 times. The images are the same. The time limits of the
  same-image check now allow for it. A lasting fix is a macOS setting, which is the user's decision
  (`reference/pjsr-gotchas.md`).
- `giga-run` ignored options it did not know, so a mistyped `--no-ai` would have started a paid run. It now stops.
- `giga-run.mjs` went from 1,113 lines to 349, `tools.mjs` from 6,423 to 374. A line-by-line comparison shows that only
  imports, exports, paths and passed-on parameters changed in the moved code.
- An agent's log was written in chunks cut at 300 characters, so messages could get lost. It now records whole lines.

**Did any image change?** No. The commit that divided `tools.mjs` gives the same result in all tool and measuring cases, the one that
divided `giga-run.mjs` in all 25 items of the rehearsal. The intended changes are in texts, names and one new file (the star layer in
the run folder); each is accepted with its reason in `test/image-check/references.json`. The whole check on the
final code: 412 items the same, none different; 10 star items of IC1805 have no reference, as before.

## Added after the first look: a level sky for galaxies (2026-12-22)

The user prefers M33's A, but its sky is blotchy, as is December's. The patches are in the stacked master; GradientCorrection
leaves a third of them. The user approved GraXpert for galaxies:

- **Without AI:** GradientCorrection, then GraXpert from the untouched image. GraXpert stays only if the sky gets more even and the
  light in rings around everything bright keeps 75 %. Otherwise, or without GraXpert, GradientCorrection stays.
- **With AI:** the gradient agent of a galaxy is told to do the same and gets the verdict from `measure_faint_signal`. Solutions
  stored for galaxies before are not used again, so the next paid run of a galaxy starts its gradient agent once more.
- **Nebulae** stay as they were.

| Finished picture A, blotches as a share of the sky | before | now |
|---|---|---|
| M33 brightness | 11.7 % | 3.0 % |
| M33 colour (R-G / B-G) | 2.9 / 3.8 % | 1.9 / 2.5 % |

M31, which fills the frame, keeps its glow and loses a violet corner. The older faint-signal check could not serve as the guard: it
lets a correction pass that digs a dark ring around the galaxy.

## Results of the second half, before the paid runs (2026-12-22)

- **The default** is the tournament. What it does not cover says in one line that it runs by gates.
- **The instructions** for M33 went from 42,190 to 6,896 characters, measured in the rehearsal. Where every old rule went is
  listed in the next section.
- **The rehearsal** (a whole M33 run, the agents and the critic replayed, no tokens): preparation, all saved versions, the
  agent's picture A, the blend C and the export are the same images as before. Picture B is different, as intended.
- **Picture B depends on the stretch that wins.** In the rehearsal `mas` won, because the recording knows no verdicts about the
  GHS versions. B then has a level sky at 0.097 and clean stars, but a dim galaxy. The fixed steps were tuned on `ghs-fixed`
  for galaxies and `ghs-faint` for nebulae; on the other stretches they were already dimmer in the first half. Its label
  names the stretch. In December's kept runs a GHS stretch won for M33 and for the Rosette in colour.
- **For the Rosette in HOO, B is now almost the same picture as the agent's kept A.** The old B was grey and unfinished.

## The paid M33 run (2026-12-23, run 46eeb5e0)

| | December (8b431dc9) | Now |
|---|---|---|
| Agent | 29 turns, 101,000 new tokens | 25 turns, 50,000 |
| Gradient agent | saved result reused | 19 turns, 60,000 |
| Critic | 14 calls, 180,000 | 18 calls, 259,000 |
| All new tokens | 281,000 | 369,000 |
| Time | 9 min | 11 min |
| Unevenness of the finished sky (spread of the sky patches, x 0.00001) | 560 | 194 (the free run: 201) |

- **The sky rule works with a real agent:** it corrected, subtracted a plane, ran GraXpert, and kept each step only after measuring.
- **Picture A is picture B, pixel for pixel.** The agent took the fixed steps with their numbers, tried one brighter curve, dropped it, and
  finished. So the user paid for the gradient, the choice of stretch and nothing else.
- **Why:** the check at the end compares with the quick finish, which has a grey sky and no local contrast. The fixed steps beat it with "high"
  confidence. The critic named flaws in A (stars thinned, outer halo cut off hard, dust lanes too orange); the agent copied them into
  `remaining_flaws` and mended none. This design kept that bar on purpose ("so the bar for the agent does not move"). That was wrong: with
  the fixed steps in the instructions, the bar has to be picture B.
- **Picture C is wasted for the same reason:** halfway to the grey quick finish is a grey picture. In December the user picked "bolder version of A".

## Raising the bar: picture B first (2026-12-23)

Why: in the paid run A was picture B, pixel for pixel. The agent had the fixed steps as its starting point and was compared with
the quick finish, which has none of them, so doing the fixed steps and stopping was enough. The user decided: "Raise the bar".
This replaces the sentence in Part 4 that the bar for the agent does not move.

- **B is made before the agent starts**, from the winning stretch with the fixed steps, without tokens. The run keeps two files:
  B without its stars and B finished. The same file is picture B at the end; it is not made again.
- **The agent starts from B without its stars.** The stretch before the fixed steps stays open beside it, for doing one of the
  steps over with other settings. The star layer is still linear.
- **The agent has to beat B.** "baseline" now means B, in the agent's own comparisons and in the check at the end. `finish` sends a
  picture back when it is the same as B, or when the critic does not prefer it: B preferred with any confidence, or a tie. It says
  which flaws the critic sees. At most `tournament.maxFinishRejections` times (2), then the picture is accepted and the user decides.
- **C is a bolder version of A again** (`tournament.bracket` "bolder"). "between" became the default on 2026-12-11, because on IC1396
  A and a bolder C were both too much and nothing calmer was offered. B is the calmer picture now. "between" and "gentler" stay.
  To watch: on both December Rosettes the user picked the in-between C, on M33 the bolder one. If the next Rosette shows A and C both
  too strong, emission nebulae get "between" back. (It did, see the end of this section.)
- **HOO pictures get the check too.** Until now narrowband pictures had none against the quick finish. B and the agent's picture are
  both without stars there, so they can be compared.
- **Where no B can be made** (no fixed list for the target, no star layer, or the steps broke) everything is as before: the agent
  starts from the stretch, is compared with the quick finish, and is sent back only when the critic clearly prefers that one.
- A picture B that ended without its stars is shown and compared, but never sends the agent back: that comparison would not be fair.

Rehearsed without tokens on M33 (recorded steps and verdicts, 2026-12-23): B is made in about half a minute, the agent's first picture is B
itself and is sent back, its second one differs from B and is accepted, C is the bolder A. The bolder curve does not make the stars grow
(709 stars in the sky, 2.26 px wide in all three). The rehearsal shows that the way works, not that an agent makes a better picture: its
steps and the critic's answers are recorded ones.

Not solved by the rehearsal: whether an agent can beat B at all. That needed one more paid M33 run.

**The paid run (2026-12-23, `run_2026-12-23_a8a9e2a2`, 10 minutes, 381,000 new tokens):** the agent beat B, narrowly.

- A is no longer B. Its first finish was accepted, so nothing was sent back. The critic: A over B with low confidence, C over both with
  medium confidence, each pair judged in both orders with the same answer.
- What the agent did to B: one contrast curve (four attempts, held back by the noise limit) and slightly stronger stars. In the ring
  300-500 px from the core the disc stands about 30 % higher above the sky (0.110 against 0.084).
- What the critic liked most, C, is the fixed bolder curve on A. The same curve on B, made afterwards without tokens, looks almost
  the same; C keeps more of the outer arms (0.096 above the sky against 0.073) and has a darker sky (0.062 against 0.074).
- Stars are 2.26 px wide in all of them.

So on M33 most of the visible step comes from a curve that needs no agent. One run on one target.

**`--no-ai` has the bolder picture too** (the user: "Add it", 2026-12-23). It is always the last one, and only targets with fixed steps
get it. Unlike C it is made without the stars: the curve goes on A's starless picture, then the star steps run again. Trial with the real
command: all other pictures are bit for bit those of the day before.

| | sky, A -> bolder | looks |
|---|---|---|
| M33 | 0.095 -> 0.074 | close to the paid run's C; stars 2.26 px wide as in A |
| Rosette, HOO | darkest tenth 0.061 -> 0.047 | more contrast, colours a little stronger |
| Rosette, colour | darkest tenth 0.046 -> 0.035 | deeper red, but a third of the picture is darker than 0.045; labelled `burn_clip, background_floor` |

It is not replaced by a gentler one when it clips, as in a run with an agent: nobody ranks these pictures and the label says what was
measured.

**The paid Rosette run in colour (2026-12-23, `run_2026-12-23_c6b03385`, 9 minutes, 375,000 new tokens):** the critic ranks A > C > B,
every pair with medium confidence and the same answer in both orders. Nothing was sent back. B is bit for bit the A of a free run.

- **The agent did the five fixed steps a second time**, on B, which has them already: sky, contrast curve, shell detail, saturation, noise
  reduction. The instructions say that they are done and that there is never a second noise reduction. After that it reduced green and
  compressed the highlights.
- The likely reason: the finished steps are listed like orders, the first with how to measure the sky and what to do about it. The agent
  measured 0.058, which is right after the contrast curve, read "Below: midtones = ...", and went down the list. Nothing stops it: the
  refusal of a second noise reduction (`galaxy-finish.mjs`) is only for galaxies.
- What it looks like: far stronger red and more structure, but the inner shell is coral pink and blotchy at 1:1. The critic named the
  blotches and called the red crimson. On M33 the agent did not repeat any step.
- C is a **gentler** A here, because the bolder curve clipped. On both December Rosettes the user picked the picture halfway between.

The user picked B: "A is too saturated to look realistic." Mended the same day, before any merge:

- **The tools refuse B's steps on B.** A picture that holds B is marked, and the mark goes where the picture goes. Refused there: the detail
  tools, the noise reduction and the chroma smoothing of the list with any settings, and its curves when they are the same. Another curve is
  a correction and allowed. On a copy of the untouched stretch everything is open. This replaces the entry for the galaxies' noise reduction,
  which did not follow copies and stayed when the stretch was put back into the same window.
- **The instructions tell the finished steps as a record**, not as numbered orders, and say why the sky stands at 0.058. How to set the sky
  is told only where a copy of the stretch is worked on.
- **They name the red the user kept**: saturation 0.53 to 0.64 (90th percentile) in the colour nebulae they kept, 0.74 in this A. The hard
  limit stays at 0.85: one rejected picture is too little to move it.
- **C is halfway between A and B for nebulae** (`tournament.bracket` still wins). The old "between" mixed A with the untouched stretch;
  now it takes picture B. Not in narrowband: on the December HOO Rosette the mix with B looked almost like A (saturation 0.85 against
  0.88), because B's steps are nearly as strong there; the C the user kept (0.74) was mixed with the stretch, and that stays.

Not shown by this: how a real agent works with the new text. That takes a paid run.

## The agent's new instructions: where every old rule went (2026-12-22)

The tournament's instructions are now their own text (`agents/llm/prompts/tournament-agent.mjs`), built from the target, the data, the
contest's result, the user's taste and the fixed steps. The older text stays as it was for `decisionMode: "gates"`; steers and warm starts got their own on 2026-12-24.

| Characters | Old | New |
|---|---|---|
| Spiral galaxy, colour | 40,257 | 6,885 |
| Spiral galaxy, colour + L + Hα | 45,729 | 7,560 |
| Emission nebula, colour | 37,745 | 6,460 |
| Emission nebula, HOO / SHO | 34,339 / 37,545 | 6,259 / 7,065 |
| Planetary nebula, colour + L + Hα | 43,547 | 7,145 |
| Reflection nebula, colour + L + Hα | 39,978 | 7,011 |

Not counting the user's own words (about 1,300 more today). A test builds the text for every kind of target with eight kinds of data and
five results of the contest, and checks the length, that each tool named is one the agent has and may call, and that no limit appears twice.

| Old rule | Now |
|---|---|
| **Kept, shorter** | |
| Stars and object apart; stretch the star layer first, check it, blend once, last | "How you work" and the fixed steps |
| Star brightness and reduction; a burn after the blend is mended by blending again | "How you work" |
| Save before finishing; look at 1:1; keep few windows open; nobody answers questions | "How you work" |
| Rationale: flaws first, measurements, no praise | "The end" |
| Hα through a mask, with its strengths | "This target", with Hα in colour data |
| L: `lrgb_combine` or `inject_luminance`; mend saturation where it arose | "This target", with L |
| Faint dust: green out, lift through an outer mask, noise reduction after | "This target", for classes with dust |
| Planetary nebulae: the outer halo first, teal kept, pseudo-OIII with Hα | "This target" |
| HDRMT only through a ring mask, `check_ringing` after it | "This target", where the tool is offered |
| SHO: green folded to gold; HOO weight; gains; hue saturation; blotches; neutral sky last; Hα as L | the steps, "This target" |
| Faint halo lifted, or pressed down where the class says so; `masked_ha_lift` last | "This target" |
| A leftover gradient corrected on the picture, or on the channel before the palette | "This target" |
| Saturated core and merged short exposures: no turns on their detail | "This target" |
| **Enforced by a tool, so no longer explained** | |
| The limits themselves | `finish` checks them; the text names each once, with its number |
| Phases of the run, repair rules and their order | the tool server refuses and says how to go on |
| Caps: raising S curves, HDRMT layers, contrast amounts, noise reduction in the masked galaxy recipe, SCNR, Hα output | the tools refuse or lower the value |
| No detail tool that brightens shells for emission nebulae; no star tools without stars | those tools are not offered |
| Integrity check before a star blend; no noise reduction on a picture with stars | the tools refuse |
| Measuring saturation, grain and burns after each step | the tools report them with their result |
| **Dropped** | |
| Four branches with two candidates each, one of them too strong; a critic pass per branch; three compositions; rejection of "timid" sets | what cost the turns: 250 to 295 per run. Now at most two versions of a step that matters |
| Calls to be dramatic, vivid, bold, "push until synthetic" | the user's own taste and choices are in the text instead |
| Look limits as goals (brightness, contrast, separation, detail gain) | advice only; the comparison side by side judges the look |
| Champions of earlier runs, the ledger of what wins, the staged order with checkpoints | they came from the older way; the tools are still there |
| Reading the memory first, writing it at the end | its notes hold limits and recipes of the older way; the user's choices take their place |
| Soft glow as a last touch | never tested against a picture without it; an M33 trial with a glow step was set aside in December (note in its config). `soft_glow` is still there |
| Free naming with run label, stage and approach of each saved version | only the ledger reads it, at the end of a run, for agents of the older way; without it the ledger goes by the saved version's notes |

**Contradictions this removed:** four values for the last noise reduction (now one), "look gates are advice" beside "you cannot complete
until the blocking rows pass", "make the dust dramatic" beside "natural, believable colour", and a star step for narrowband that told the
agent to use `open_image`, which is always refused. The tool server also kept reminding a tournament agent of missing branches; it no longer does.
