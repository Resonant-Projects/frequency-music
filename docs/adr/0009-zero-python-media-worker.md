# Zero-Python media worker with compiled Rust DSP CLI (`media-dsp`)

The Mac Pro media worker and **Pre-Ear QC** acoustic analyzer will contain no Python runtime or virtual environments (`pedalboard`, `dissonant`, `scipy`, `pyloudnorm` are explicitly excluded). Orchestration stays in TypeScript (`media/`), while deterministic DSP quality checks, Sethares pairwise spectral roughness, pitch verification, harmonicity/centroid analysis, and FFI calls to `/Library/Application Support/MTS-ESP/libMTS.dylib` live in a small compiled Rust CLI (`media-dsp`) alongside the Mac Pro baseline of SuperCollider 3.14.1 and FFmpeg 9.1.

## Considered Options

- **Isolated `uv` Python environment inside `media/` (`pedalboard` + `dissonant` + `pyloudnorm`)** — rejected: introduces a Python runtime and native wheel maintenance burden on Mac Pro when native tools and real DAW rendering cover the workflow cleanly.
- **Pure TypeScript DSP + `bun:ffi` inside `media/`** — rejected: a compiled Rust CLI (`rustfft`, `ebur128`, FLAC/WAV decoding, `libloading` for `libMTS.dylib`) gives SIMD speed, deterministic standalone CLI verification (`media-dsp`), and safer native C-ABI integration than JS FFI.

## Consequences

- The Wave 3 roughness-analysis spec (`render-ladder` §3.4, which named the Python `dissonant` package) is superseded by `media-dsp`.
- `media/` CI and the `ai-5090-02` container image include a Cargo build stage for `media-dsp` so identical deterministic QC runs on both Mac Pro and Linux.
- Tier 2 studio plugin hosting uses Mac Pro's real installed DAW ecosystem directly rather than a Python plugin host wrapper.
