# Brief: redesign how the agentic pipeline makes decisions

## Goal
Make the agentic processing produce images that look as good as the data allows, judged by eye, instead of the safest image that passes a fixed list of metrics. It must work for any user with only their own images.

This is a design task first. Read the code and the evidence below, propose a design, and agree it with the user before changing much. Keep the existing pipeline running throughout: new behaviour goes behind config switches, as `gatePolicy` does today.

## What is wrong now
1. **Gates are a pile of one-off fixes.** `agents/llm/gate-contract.mjs` and `evaluateFinishGates` in `agents/llm/tools/finish-gates.mjs` hold about 45 blocking checks. Most were added after one bad image (the white core on NGC4490, the cooked bulge on M74, the brown dome on M74), then applied to every target of the class.
2. **The agent works toward the gates.** It backs off (darkens, desaturates, flattens) until every gate passes. With nothing blocking, it stops early: M33 trial 1 under the new `gatePolicy: "defects"` finished on its first try at nearly the old stretch.
3. **The critic is the best signal, but it's only advice.** In seven M33 runs the independent critic always named the real problem ("under-stretched", "background crushed", "dark moat", "crunchy texture"). It only blocks under `gatePolicy: "defects"`, and its 7.5 bar is a guess: nothing scored above 6.6, including the run the user accepted.
4. **The stretch recipe decides the result, not the agent.** The default path (Seti stretch, core guard, then masked lifts) plateaus at about half the stretch the data supports. The user's own recipe matched their hand-processed result in one go: three GHS passes on the starless image (`ghs2` with `D3`), stars stretched separately.
5. **The agent overrides settings it should treat as limits.** Given softer `masked_galaxy` settings in the profile (wider mask, gentler LHE), it went back to stronger ones (LHE 80 px / 0.36, HDRMT, black point 0.12).
6. **Reference images don't scale.** The sky band and several thresholds come from `agents/calibration/approved-images.json`. That file holds the original developer's paths: only 19 of 33 entries exist on this machine, and the only rejected example (NGC4490) is missing. Each user has only their own images.

## Evidence (read these first)
- `AstroWork/NGC598/agentic_ghs3/iteration_04.md`: M33 trials 1–6, with radial brightness profiles against the user's Siril version, critic scores and what blocked each run.
- The user's hand-processed reference: `AstroWork/NGC598/M33.fit` (Siril: GraXpert, three GHS passes on the starless layer, stars separate).
- Accepted result: `AstroWork/NGC598/M33_agentic_trial6.*` (three-pass GHS, softened masked galaxy finish, critic 6.4).
- Commits on main from `9344a73` to `361e1b1`:
  - the defects gate policy and `LOOK_GATES`;
  - the critic blocking the finish, with a rejection cap counted only at finish;
  - the third GHS pass;
  - `finish_style`;
  - `edge_softness` made advisory.
- Earlier sign of the same problem: `AstroWork/NGC598/agentic/iteration_01.md`–`03`. A bright state was dropped, and the colour gates drove a galaxy-wide desaturation; commit `c4aff0f` patched it.
- Skill notes: `.claude/skills/pixinsight-pipeline/SKILL.md` (gate policy and multi-pass GHS rows in the tuning table).

## Directions to evaluate (not a fixed plan)
- **Critic-led decisions.** The eye picks between candidates (side by side, against the best saved state); metrics explain and veto real defects only.
- **Calibrate the critic** on the user's approved images so its bar fits that user. Consider a stronger model as the critic.
- **Recipes as first-class choices.** Prep tries a few stretch recipes (Seti + core guard, multi-pass GHS, MAS) and the critic chooses, instead of one recipe per class.
- **Profile values as ceilings.** Per-target settings the agent cannot exceed.
- **Per-user taste instead of a shared image pool:**
  - a small local set of the user's own approved results, shown to the critic as examples rather than turned into thresholds;
  - metrics measured against the target's own data (keep the detail and faint signal the data has);
  - an A/B choice at the end of a run that builds up the user's preferences.
- **Simplify the gate list.** Keep only defects: clipping, grain, gradient, star bloat or loss, garish colour, visible seams.

## Constraints
- **Runtime:** PixInsight PJSR over the file bridge (V8). RC-Astro tools need PixInsight launched with their module (`scripts/pi-relaunch.sh --kill`). Read `CLAUDE.md` for the critical rules.
- **Defaults:** the default behaviour stays as it is until the user approves a change. `npm test` must pass.
- **Cost:** runs cost tokens. Prefer back-testing against existing outputs over reprocessing, and agree before launching full runs.
- **The user's preferences:** vivid, high-contrast results. They prefer the contrastier trial 3/6 look to a soft copy of their own stretch.

## Done looks like
A written design the user has agreed to. Then an implementation behind a config switch, shown on M33 (`NGC598_ghs3d.json` as the baseline) and on at least one non-galaxy target, with tests passing and the skill notes updated.
