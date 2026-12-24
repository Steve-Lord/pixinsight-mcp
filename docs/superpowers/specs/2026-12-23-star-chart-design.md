# Star charts: a few well-chosen names on each finished picture, and a chart of its field

Status: approved 2026-12-23.

## Why

The user wants to know what is in a finished picture. The first trial on M33 named 14 objects inside the galaxy but not
M33 itself, and with every list switched on the names buried it. The user's words: "we do not want to flood the image, so
being selective when there are a lot of objects", and M33 "did not label itself".

## Goals

- Every run leaves a labelled copy of each picture, plus a printable chart of the field and a "where in the sky" map.
- The main object always carries its own name, larger than the others.
- Few names: at most 10 on a picture, 25 on a mosaic, chosen by how well known, bright and large an object is.
- The same for pictures that are already finished, with one command.
- No tokens and no internet. Choosing and placing the names runs in Node, so `npm test` covers it without PixInsight.

## Non-goals

- Coordinates inside the finished picture's own file.
- Star names, constellation lines or a coordinate grid on the picture. The chart shows the stars and the grid.
- Labels in the older scripted process (`run-pipeline`).

## Anti-goals (a failure even if it works)

- Changing a finished picture. Names go on a copy.
- A name at the wrong place, or a labelled copy that shows another version than the picture beside it.
- A run that fails, or loses its pictures, because of the names.

## Approaches

| Approach | Trade-off |
|---|---|
| PixInsight's own labels | Less work. It thins out by brightness or drops whole lists, does not know the main object, and puts a large galaxy's name close to its core. |
| **Our own selection and placing, PixInsight draws** | More work. It knows the main object, joins entries for the same object, and the rules can follow the user's taste. |
| Everything our own, without PixInsight | Names could be switched on and off anywhere, but the coordinates and the drawing would have to be rebuilt. |

The user picked **our own selection** on 2026-12-23, after seeing the sketches.

## What the trials showed (2026-12-23)

Sketches in `~/AstroWork/star-chart-trial-2026-12-23/`: `selected_names_six_pictures.jpg`,
`mosaic_everything_and_selected.jpg`, `M33_selected_names.jpg`.

| Picture | NGC/IC entries | Names in the sketch |
|---|---|---|
| M33 | 15 | 10 |
| M42 | 8 | 6 |
| M8 and M20 | 8 | 5 |
| M31 | 4 | 4 |
| Bubble | 2 | 2 |
| Rosette | 5, all the same nebula or its parts | 1 |
| Three-field mosaic | 610 | 25 |

- M33 was missing because the trial script skipped everything larger than half a degree. PixInsight's list has it.
- The master's coordinates fit the finished picture to 0.13 pixel (M33, 83 stars). All 11 finished pictures checked have
  the same size as their master.
- The name of a run finds the main object in all 13 single-object runs tried (M33, Rosette, M8_Lagoon_Nebula, IC1396 ...).
  The three field and mosaic names tried match nothing, which is right: they have no main object.
- PixInsight's chart leaves out IC 133 because the object (magnitude 18.45) is fainter than its automatic limit: 3.5
  magnitudes below the faintest star drawn (14.6), so 18.1.
- Two overlays and two charts took 7 s together. A labelled M33 as a full-size JPEG is about 3 MB.

## How it works for the user

After a run, with or without AI, next to each picture `<picture>.xisf`:

| File | What it is |
|---|---|
| `<picture>_names.jpg` | full-size copy with the names |
| `<target>_<run>_chart.pdf` | the field as a chart, the main object as its title |
| `<target>_<run>_where.pdf` | where the field lies in the sky |

- On `/finalists` a "Names" switch shows the pictures with and without names.
- Picking a picture also makes its labelled copy and the charts the final ones (`<target>_giga_names.jpg`, `_giga_chart.pdf`,
  `_giga_where.pdf`).
- In the config, `"names": false` switches it off. `"names": { "max": 6, "add": ["IC 135"], "skip": ["NGC 1975"] }` adjusts it.
- For a picture that is already finished:

```
node scripts/astro-tools.mjs names --in M33_giga.xisf --master <its master>.xisf --target M33 [--max 10] [--add "IC 135"] [--skip "NGC 1975"]
```

## Choosing the names

1. **Lists:** Messier, NGC/IC and Caldwell, from PixInsight's own files. The Sharpless, vdB and Barnard nebula lists are used
   only when those three have nothing in the picture.
2. **One object, one name.** Entries are joined when the lists refer to each other, when they carry the same nickname close
   together, or when they have the same place and a similar size (not for galaxies). The number shown is Messier, then
   Caldwell's NGC/IC number, then NGC, then IC. The Rosette becomes "NGC 2237 Rosette Nebula"; "Rosette A" and "Rosette B"
   are parts of it and get no name.
3. **Main object:** the run's name, looked up in the lists, if that object lies in the picture. If not, a Messier or nicknamed
   object that covers the middle of the picture. Otherwise there is none, and all names have the same size.
4. **Order of the others:** Messier, then nickname, then NGC before IC, then bright and large. In fields wider than 10 degrees
   nebulae with a nickname rank with the Messier objects, and size counts more (added after the user saw the mosaic).
5. **Left out:** objects in the empty border of a mosaic, and entries without a known size, unless they are NGC objects inside
   the main object (NGC 206 in M31).
6. **How many:** 10. Fields wider than 10 degrees: 25. The main object counts as one; `add` always gets in.

## Placing and drawing

- **Main object:** number in bold, nickname below it, beside the object where the picture is dark, never on its core.
- **Small objects:** a thin ring with the name next to it. **Larger ones:** no ring, a thin line from the name to the object.
- Names never overlap each other or a ring, and stay inside the picture. If there is no room beside an object, its name moves
  further away with a line. Only if that fails too is it left out, and the run says which one. (The sketch lost M20 this way.)
- Text size follows the picture's shorter side, white with a soft shadow, as in the sketches.
- Names are chosen and placed once per run and kept in the run's folder, so all its pictures carry the same names at the same
  places. A version made later by steering gets them too.

## Where the coordinates come from

The master's plate solution. When the preparation crops, the run already follows how far the picture has moved (built for the
Gaia comparison), and the names use the same shift. If the sizes do not fit together, no names are drawn: a wrong place is
worse than none. The command needs no `--master` for a picture that has a plate solution of its own.

## The charts

PixInsight's chart tool, used without its window as in the trial. Its limit for faint objects is set so that
everything named on the picture is also on the chart, IC 133 included.

## When something goes wrong

- No plate solution, or an error while drawing: the run says so in one line and ends normally with its pictures.
- When a picture is picked that has no labelled copy, the earlier `_giga_names.jpg` is removed, so it never shows another
  version. It can be made again with the command.
- The command refuses to replace a file that it did not write itself, unless `--force` is given.

## Checks

- Unit tests for joining, choosing and placing, with the real list entries of M33, Rosette, M8, M31, M42 and the mosaic.
- Expected on every one of them: the main object is named, no two names overlap, nothing in the black border, M20 present.
- A test that the names stay in place when the preparation crops.
- A case in the same-image check for the labelled copy, and all existing cases unchanged: no finished picture may differ.
- At the end: the user's pictures from the table made again with the finished command, to look at.

## My calls, to check while reading

- Names and charts are made in every run, without asking.
- The labelled copy is a JPEG, not a second XISF or PNG: about 3 MB instead of 40.
- Nebula outlines are not drawn; the sketches look calmer without them.

## Left to the builder

File names inside the code, the exact weights for bright and large, how far a name may move, and the order of the work.
