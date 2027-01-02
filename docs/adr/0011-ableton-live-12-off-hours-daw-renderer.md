# Ableton Live 12 Suite as off-hours Tier 2/3 DAW renderer on Mac Pro

Unattended Tier 2/3 studio rendering on Mac Pro drives **Ableton Live 12 Suite** directly inside a user-session macOS `LaunchAgent` during a configurable off-hours window (default **01:00–07:00** local time, plus manual **"Audition Now"** overrides when no DAW is active). Each House Rig voice lives in a calibrated Ableton Rack `.als` template exposing 8–16 standardized Macro knobs (drift/vibrato locked off), certified by `media-dsp verify-rig`. Per experiment, the worker clones and patches the template `.als` XML directly for each arm (injecting `.ascl` tuning, MPE MIDI clips, and Macro values, plus `media-dsp` driving `libMTS.dylib` for non-MPE MTS-ESP clients), writes a combined multi-track `takeover.als`, bounces each arm via SoundFlow/AppleScript triggering Ableton's native offline Export Audio (while holding `caffeinate -di` and refusing to interrupt an open Pro Tools, Logic Pro, or Ableton session), and persists the live project under `/Volumes/Storage/FrequencyExperiments/`.

## Considered Options

- **Headless in-process AU/VST3 plugin host (`pedalboard` or custom C++/Rust host)** — rejected: introduces a separate host abstraction and forces rebuilding DAW sessions afterward instead of rendering straight inside Keith's real studio DAW.
- **REAPER headless CLI (`reaper -renderproject`)** — rejected: not installed in Keith's studio workflow; produces `.rpp` projects instead of native Ableton Live 12 sets.
- **Live Max for Live LOM OSC parameter mutation or raw `.aupreset` binary swapping** — rejected for arm rendering: baking `.ascl` tuning, MPE MIDI, and standardized Rack Macro values directly into diffable per-arm `.als` XML avoids live OSC handshake races and brittle third-party plugin GUI clicking while keeping Max for Live devices (such as `Envelop for Live` and `MTS-ESP MIDI Client MPE.amxd`) available inside templates.
- **Real-time capture through Loopback/Omnibus or Pro Tools PTSL** — rejected for v1: real-time capture is slower (1×) and ties up CoreAudio routing, while Pro Tools lacks Ableton 12's native `.ascl` Tuning Systems, native MPE, and XML `.als` sets. Both remain options for Phase 2 Studio Desk Mode (Atmos, UAD-2 OCTO, Flock analog chains).

## Consequences

- Every Tier 2/3 **Listening Experiment** is already a live, openable Ableton Live 12 session on `/Volumes/Storage/FrequencyExperiments/`, making Studio Takeover zero-translation.
- All five commercial House Rig families (`Diva`/`Zebra2`, `Piano V3`/`Noisy2`/`Kontakt 7`, `Pigments`/`Synclavier V`/`DX7 V`/`Vital`/`Reaktor 6`, `dearVR Pro`/`Altiverb 7`/`Pro-R 2`/`ValhallaRoom`, plus Tier 1 SuperCollider) are assembled and certified via `media-dsp verify-rig` (≤ 0.5¢ pitch accuracy, deterministic bounce, verified Macro modulation, zero iLok/modal stalls) before entering unattended rotation.
- Autonomous Mac Pro DAW renders execute only during the off-hours window; Tier 1 SuperCollider renders can still execute independently on `ai-5090-02` when Mac Pro is outside its window or asleep.
- Unattended rendering requires Keith's Mac Pro user session to remain logged in (with display awake/unlocked as needed for Export Audio automation).
