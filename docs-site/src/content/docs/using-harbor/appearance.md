---
title: Appearance and audio
description: Theme, dot background, the audio equalizer, the now-playing widget and reading surfaces.
sidebar:
  order: 4
---

Harbor ships with a dark **Midnight** theme and a light **Paper** theme. Switch themes in Settings.

## Background

The page background is a Vanta.js dots field. Vanta and its renderer are vendored under `public/vendor/` and loaded from disk; there is no CDN request.

## Audio equalizer

The audio equalizer (48 bars) uses the active theme's accent colour. **Auto equalizer** is on by default.

On Windows, Harbor reads the real sound output of this computer with WASAPI loopback and draws 48 frequency bands from it at 60 frames per second:

- Each bar uses bright accent highlights, smoothed attacks, slow releases and held peak caps so spikes stand out and fall smoothly.
- Harbor samples the helper at a steady rate and keeps the last levels for up to 1.4 seconds during short gaps instead of flashing to the animated fallback.
- The bars follow the music in Helium, Spotify or any other app, and also sound that has no media session.
- Harbor keeps only the spectrum levels; it does not record audio.

The helper starts when a browser uses the audio background and stops after 15 seconds without requests. Set `HARBOR_AUDIO_LEVELS_DISABLED=1` to turn it off.

On other systems, or when loopback capture is unavailable, the bars fall back to the now-playing media session and an animated pattern.

### Live capture

For live capture from a tab, screen or microphone, start listening from **Settings > Themes > Audio** and pick **Tab or screen audio** or **Microphone**.

With Tab or screen audio, the browser shows its own sharing bar while Harbor listens; a web page cannot hide that bar. Use **Stop sharing** in the bar or **Stop listening** in Harbor to end capture.

Turn **Auto equalizer** off in the Audio menu or the audio background controls to keep dots until you choose Equalizer. Picking **Dots** while sound plays also turns Auto equalizer off. The audio button in the top bar, and the same button inside Chat, switches between the audio background and plain dots at any time.

When an audio background is active, both the dots and the audio equalizer stay behind the app shell: text, cards and controls always paint above them.

## Reading surfaces

The Chat page uses an opaque reading surface in plain style. When the audio background is active, the Chat surface turns translucent so the bars and dots show through behind a dimmed layer while text stays readable.

## Now-playing widget

A now-playing widget in the bottom-right follows the Windows media session (Helium/YouTube Music, Spotify and other desktop players) with transport controls and progress.

- Drag its header to move it anywhere in the window; the position is saved in this browser.
- Turn it off or back on with **Music widget** in Settings.
- During short gaps such as a track change it keeps the last track instead of flashing offline.
- When a track changes, the local server looks up its cover art on YouTube Music (fallback: iTunes Search), downloads the image and returns it inline as a data URL. The page itself makes no remote image requests.
