# Steer edges: corner wedges, edge tools, steers that fix or say (2026-12-15)

Approved by the user ("All three"), after their steer D on IC1805 30D (run 1f63f975) came out unchanged from A.

## Why

The user asked the steer agent to fix three things on finalist A: "Top right definitely has issues, edge line coming
in diagonally in bottom right. Not sure if bottom left is nebulosity of noise." D differed from A by a 1 % blue drop
in the sky. The causes:

- **The diagonal edge.** A low-coverage stacking wedge sits in the bottom-right corner, about 230 x 240 px of
  3520 x 2344. In the linear image its noise is twice the interior's.
  - Prep's autocrop walks full-width strips, so a corner wedge never trips it.
  - The autocrop is also off for IC1805: its config doesn't set `autoCropBorder`.
- **The agent had no tool for it.** There is no crop tool, and its masks are radial around the subject or
  luminance-based. Its "top right" fix used the radial `sky` zone, which is 45 % of the frame.
- **The instructions pushed a token change.** "Do only what the words ask, the smallest change that does it", plus
  "ONLY targeted, minimal touch-ups". The user's words described problems, so the agent did the minimum.
- **An unchanged image became a card.**

## What

1. **Prep: corner wedges.**
   - After SPCC, every prep checks the four corners of the frame on a grid of small blocks.
   - A block is low-coverage when its noise is high (MAD above 1.8 × the interior's) or its median is high
     (4 MAD above the interior's), the same signature the strip walk uses.
   - The flagged blocks connected to a corner form its wedge.
   - The frame is trimmed on whichever side removes each wedge for the least area, capped at 18 % per side.
   - It always runs, whether or not `autoCropBorder` is set. It trims only when a wedge is found.
   - Turn it off with `prep.cornerWedge: false`.
2. **Steer tools,** shown only to a steer (`brief.steer`):
   - `crop_edges`: trims pixels off each side of a view, with a DynamicCrop.
   - `region_mask`: a feathered mask for a corner, a side, a rectangle, or one side of a straight line through two
     points (for a diagonal seam).
3. **Steer behaviour.**
   - The steer instructions now say:
     - fix each problem the words name, in the place they name;
     - preview that area before and after;
     - make a change the user will see;
     - say in the finish notes what could not be fixed, rather than making a token change.
   - After an agent steer, the new image is compared with its parent on a 3 × 3 grid. If the size is the same and no
     cell's per-channel mean |Δ| reaches 0.015 (about 4/255), the steer fails with "no visible change: <agent's
     notes>". No card is added.

## Calls I made (the user can overrule)

- The visibility threshold of 0.015 per cell. D peaked at 0.0105, which the user judged identical to A.
- The wedge trim picks the side by least area lost. A corner wedge never triggers a trim on both sides.
- The edge tools are steer-only. Normal runs must not crop: the finalists, the critic's comparisons and the starless
  deliverable all assume a fixed frame.
- The warm-start rules for a plain `--base-run` without a steer keep their conservative wording.
