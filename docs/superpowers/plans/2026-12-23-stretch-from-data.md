# Stretches from the data: plan

Spec: docs/superpowers/specs/2026-12-23-stretch-from-data-design.md. Worked through inline, tests first, one commit per task.

1. **Planner** `agents/llm/stretch-plan.mjs` (pure): `WANTED`, `sceneOf(blocks)`, `planStretch(scene, looks, wanted, { nebula })`,
   `chooseLook(tries)`. Tests: the same picture from raw data 36 times brighter; strongest channel, not luminance; grain limits;
   weakest sufficient cleaning; more passes only when they help; same input, same plan.
2. **PixInsight side** `agents/ops/stretch-sequence.mjs`: `measureBlocks`, `applySequence` (colour above the sky, mono channels).
3. **Round** `agents/llm/planned-stretch.mjs` replaces `ghs-adaptive.mjs`: `createPlannedStretch` with one stretcher per version;
   `deterministic-prep.mjs`, `nb-recipes.mjs`, `recipe-stage.mjs` (softer retry removed), L channel of LRGB runs.
4. **Fixed finish**: steps that set the brightness only for stretches that were not aimed at a level; A = `ghs-middle`.
5. **Checks of finished pictures** in runs without AI (`agents/ops/picture-levels.mjs`), and for picture C.
6. **Ha without AI**.
7. Tests, same-image check, 13 targets, docs and skill.
