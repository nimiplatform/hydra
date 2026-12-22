# Hydra Video Synth

Hydra Video Synth is a live-coding WebGL modular video synthesizer adapted for Nimi Desktop and Hosted Web. Chain visual sources (`osc`, `noise`, `voronoi`, `shape`, `gradient`, webcam, and audio-reactive FFT inputs) with coordinate, color, and modulation transforms directly over a fullscreen GPU canvas, compose or remix patches in natural language with the Nimi AI Visual Patch Director, and organize named patches in your Nimi PC Patch Library.

## First steps

1. Open Hydra Video Synth to start live coding immediately—no sign-in is required for Guest Preview. An animated starter sketch runs on the fullscreen WebGL canvas with the translucent CodeMirror editor ready on top.
2. Edit any parameters directly in the editor and press `Ctrl+Shift+Enter` (or click the Play button in the top-right toolbar) to evaluate the entire patch, `Ctrl+Enter` for a single line, or `Alt+Enter` for a code block. Use the Shuffle (`random sketch`), Mutator (`dice`), and Capture (`Ctrl+Shift+S` for PNG + JS export) icons anytime.
3. Click **AI Studio** in the top-right toolbar to open the collapsible Nimi AI Visual Patch Studio. Describe a visual mood or music vibe (for example, `"cyberpunk neon rain ripples pulsing gently"`), stream runnable Hydra JS code, and click **Apply & Run Live** (or **Insert**) to evaluate it immediately. You can also **Remix** or **Explain** your active editor patch line-by-line.
4. Click **Patches** in the top-right toolbar to save, load, and delete named visual patches in your Local Guest Drafts or your connected Nimi PC Patch Library.

## Models and configuration

AI routing and model credentials are managed through Nimi Center on your Nimi PC. Hydra Video Synth never asks for third-party API keys.

- **AI Visual Patch Director (`synth`, required for AI actions):** Generates runnable Hydra JavaScript patch chains from natural-language prompts, remixes/mutates the active editor patch, and explains Hydra signal chains step-by-step.

## Data handling and storage

- **Local Patches (before connecting Nimi):** All live WebGL synthesis, built-in presets, webcam/audio-reactive inputs, PNG/JS capture, and Local Patches work locally in your browser (`localStorage`) without signing in.
- **Nimi PC Patch Library (when connected):** Uses Nimi Runtime managed storage (`scope.client.storage`) under your connected Nimi account (`hydra/v1/patches.json`, spilling over to Runtime `assets` automatically if a library grows beyond the JSON size limit). Hydra only reports a patch as saved to Nimi PC after Runtime confirms the write.
- **Explicit local-to-PC saving:** Local browser patches are never silently merged into a connected Nimi PC account and no automatic import popup appears on sign-in. You decide explicitly when to save any active or local patch to your Nimi PC library.
- **Disconnect, revocation, or sign-out:** Any in-flight AI stream is cancelled immediately. Transient disconnects preserve your active shader code, WebGL canvas, and local patches; explicit sign-out or revocation clears the in-memory Nimi PC patch library cache.

## Known limitations

- **WebGL required:** Live video synthesis requires hardware or software WebGL support in the host renderer.
- **Camera and microphone permissions:** Hydra boots with built-in synthetic audio and visual signals by default and never requests camera or microphone permissions on startup. Microphone audio (`a.fft`) and webcam (`s0`) are only requested when you explicitly toggle them in the toolbar or evaluate `s0.initCam()`.
- **Offline extensions browser:** Community Hydra extensions fetched from GitHub require internet access; all core synthesis, built-in presets, P5.js support, and Nimi AI/storage features work without external CDNs.
- **Separate Desktop and Web partitions:** Nimi Desktop (`managed-web`) and Hosted Web (`web`) use separate Runtime storage partitions. Use `.js` export (`Ctrl+Shift+S`) to move individual patches across partitions if needed.

## Help and source

- Adapted Nimi fork: https://github.com/nimiplatform/hydra
- Upstream Hydra project (AGPL-3.0): https://github.com/hydra-synth/hydra
- Hydra documentation and API reference: https://hydra.ojack.xyz/docs
- Issue tracker and support: https://github.com/nimiplatform/hydra/issues
