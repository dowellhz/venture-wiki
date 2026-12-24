# PptxGenJS local runtime patch

This directory vendors the CommonJS runtime and type declarations from
`pptxgenjs@4.0.1` under its MIT license.

The upstream package declares `image-size`, but its generated 4.0.1 runtime does
not import or execute it. The only reference is inside the commented-out,
explicitly unused `getSizeFromImage` function. The local package therefore keeps
the runtime's actual `jszip` dependency and omits `image-size`, whose ICNS,
JXL, and HEIF parsers have unpatched infinite-loop advisories.

When upgrading PptxGenJS, replace the vendored files from the exact upstream
package, rerun the presentation baseline tests, and remove this local package if
upstream no longer declares the vulnerable unused dependency.
