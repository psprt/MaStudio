# MaStudio

**MaStudio** is a cross-disciplinary symbolic CAS, interactive 2D/3D graphing, statistics, financial modeling, computable notebook with physical page-turn presentation mode, and infinite sketch canvas workbench — built offline-first as a PWA.

- **Live App**: [https://mastudio.pages.dev/](https://mastudio.pages.dev/)
- **Release Repo**: [https://github.com/psprt/MaStudio](https://github.com/psprt/MaStudio)

## Highlights

- **Symbolic CAS & AP Calculus BC**: Limits, sided derivatives, indefinite/definite integrals, Taylor & Padé approximations, series convergence tests, ODE slope fields, Euler's method, **solid of revolution (`solidRev`)**, and **volume by known cross-sections (`crossSection`)** (`square`, `semicircle`, `equilateral`, `isoscelesRightLeg`, `isoscelesRightHyp`, `rectangle`, `triangle`, `quartercircle`) with interactive 3D slice visualization.
- **Linear Algebra & Optimization**: RREF, rank/nullity & kernel basis, LU/QR/Cholesky/SVD decomposition, eigenvalues/eigenvectors, Markov chains, linear programming, and simplex.
- **Interactive 2D / 3D Graphing & Animation**: IQR-based asymptote breaking & smart Y-range clipping (crisp `tan(x)`, `sec(x)`, `1/x`), **independent X/Y axis zoom** (`X+`/`X−`/`Y+`/`Y−`/`1:1`, `Shift`/`Alt`+wheel, axis-margin wheel & directional pinch), implicit curves/surfaces, vector fields, parametric/polar plots, slider & plot animation, GIF/PNG/Markdown/PDF export.
- **Notebook Presentation Mode (`演示模式`)**: Paginated book-style slides with **real-time Euclidean geometric 2D paper-fold page-turn physics** (opaque matte back in single-page mode, upright non-mirrored reverse face in spread mode, touch/trackpad/mouse drag following), portrait-aware single/two-page spread toggle, **smooth continuous laser pointer**, embedded auto-hiding HUD, Markdown + LaTeX formula rendering without mobile overflow.
- **Symbolic Exact Values & Upright Discipline LaTeX**: Exact degree/radian special-angle evaluation and linear-radical combining (e.g. `sin(15 degrees) + cos(15 degrees) = √6/2`), leak-proof `sqrt`/`cbrt` radical conversion, and clean upright rendering across Chemistry, Physics, Economics, Accounting & Statistics.
- **Statistics, Physics, Chemistry & Finance**: Regression, hypothesis testing, distributions, circuits/optics/kinematics, stoichiometry/titration/molecular diagrams, TVM, NPV/IRR, CAPM, Black-Scholes, and DuPont analysis.
- **Three Unified Modes & Cross-Platform Polish**: **Calculator (`计算台`)**, **Computable Notebook (`笔记本`)**, and **Infinite Canvas (`演草板`)** with a single local handwriting recognition engine, upgraded bilingual natural-language intent parser, full keyboard shortcuts, 501+ randomized command examples, bare `\ce{...}` / `\pu{...}` mhchem rendering, envelope-locked slider plotting, 3-row mobile formatting toolbar, InkSheet-style **click-again custom color + system `EyeDropper`**, clean reset swatch, PWA standalone bottom scroll clearance, zoom-adaptive (`≤ 80%` to `175%`) header & sidebar auto-collapse grace, edge-to-edge **Zen Mode**, Wacom/stylus barrel button support, and three UI themes (**Skeuomorphic**, **Liquid Glass**, **Flat**).
- **Collab Code & Snapshots**: 6-character Collab Code invites, live shared rooms, read-only/embed links, and local IndexedDB snapshots unified under one header icon — powered by a slim Cloudflare D1 backend.
