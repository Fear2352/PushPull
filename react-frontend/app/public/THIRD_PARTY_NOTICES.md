# Third-party notices

This file enumerates third-party assets bundled in `react-frontend/app/public/`.

---

## MuscleMap (heatmap-front.svg, heatmap-back.svg)

**Asset:** `heatmap-front.svg`, `heatmap-back.svg` — body silhouette + muscle region SVG paths used by `<MuscleHeatmap>` on the `/stats` page.

**Source:** [melihcolpan/MuscleMap](https://github.com/melihcolpan/MuscleMap) — pinned to commit `7dc03071e03052e8bd4f6351e9176994cd28aa7d`.

**License:** MIT.

**Generation:** Path data is mechanically extracted from MuscleMap's Swift source files (`Sources/MuscleMap/Data/MaleFrontPaths.swift` + `MaleBackPaths.swift`) by `react-frontend/app/scripts/extract-musclemap.mjs` (a one-shot Node generator). The lats overlay (`<g id="muscle-lats">` on the back view) is hand-authored — MuscleMap has no `lats` slug — and is committed in `scripts/musclemap-overlays.ts`.

**Modifications:** The back-view paths are pre-translated +718 px on the x-axis in upstream so front+back fit a single canvas. The extractor subtracts 718 from the initial M coordinate of every back path so both SVGs share `viewBox="0 95 727 1280"`. No other geometric transforms are applied.

**License text:**

```
MIT License

Copyright (c) 2026 Melih Colpan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
