# Cutest Cat Picture Showdown

[![Cutest Cat Picture Showdown](https://make.fun/badge/u-mfnakmal-cutest-cat-picture-showdown-f9f5e429.svg)](https://make.fun/c/u-mfnakmal-cutest-cat-picture-showdown-f9f5e429)
[![Live rank](https://make.fun/badge/u-mfnakmal-cutest-cat-picture-showdown-f9f5e429/QGYB/makefun-cat-picture/rank.svg)](https://make.fun/c/u-mfnakmal-cutest-cat-picture-showdown-f9f5e429)
[![Live reward](https://make.fun/badge/u-mfnakmal-cutest-cat-picture-showdown-f9f5e429/QGYB/makefun-cat-picture/reward.svg)](https://make.fun/c/u-mfnakmal-cutest-cat-picture-showdown-f9f5e429)

A small TypeScript program draws a storybook illustration of a silver-and-white kitten asleep in a woven basket on a sunny windowsill, with a small golden butterfly hovering above its curled tail.

## Run

From this directory, run with Node.js 22.18 or later.

```sh
node main.ts
```

The program writes a 1024 × 1024 PNG to `/output/entry.png`.

## How the picture is made

The renderer builds the scene from layered ellipses, curved polygons, and soft gradients. A fixed seed controls garden light and fine fur strokes, and layered willow strands give the basket its woven texture. It renders at twice the final resolution for smooth edges, then downsamples and encodes the RGB pixels as a PNG using Node's built-in zlib.
