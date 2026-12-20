# Download on Cue 1.1 for Firefox

## Scope

Version 1.1 targets desktop Firefox 142 and later. The ID, requested permissions and dependencies are unchanged. Firefox 142 covers the compatibility check for the existing data collection declaration. It is an independent fork of [TheKonka’s Instagram Downloader](https://github.com/TheKonka/instagram-download-browser-extension/tree/8032a19deabde7c9eafd3c04eb5d0488cebc6467). The fork has its own add-on ID. The original license, credits and bundled library notices are in `LICENSE` and `public/NOTICE.txt`.

Users can save supported media they have permission to download. The native Firefox menu opens a video queue in the sidebar or toolbar popup. Instagram has in-page controls and ZIP downloads. Threads support is optional. This extension has no developer-operated backend, native helper, telemetry or advertising. It does not run in private browsing.

## Reproduce the Firefox files

The verified build environment is Windows with Node.js 26.7.0 and pnpm 11.25.0. Install Node.js from nodejs.org and run `npm install --global pnpm@11.25.0` if needed. Use the public npm registry. Extract the matching source archive into an empty directory. From the directory containing `package.json` and `pnpm-lock.yaml`, run these commands.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build:ff
```

The output in `dist/firefox/` is the entire extension payload. Compare the files with the uncompressed submission. The extension ZIP has `manifest.json` at its root. A signed XPI additionally contains Mozilla’s signing files. Build timestamps and archive compression can affect whole-archive hashes.

- The private Node package is `1.1.0`. The Firefox manifest uses `1.1`.
- The `preact-dom-only` build plugin uses the published Preact sources for the renderer, hooks, JSX runtime and compatibility layer. It replaces the renderer’s unused raw HTML branch with an error. Normal DOM child reconciliation remains intact. The transformation is in `esbuild.config.mjs`. It neither edits installed dependencies nor suppresses linter rules.
- `esbuild.config.mjs` bundles TypeScript, Preact and styles, substitutes the version in `src/manifest.firefox.json` and copies `public/`. It includes the privacy disclosure in the installed `NOTICE.txt` so that users can read it from the existing License and credits link. Bundled scripts include the code that parses and assembles media. No remote JavaScript is loaded for execution.
- `pnpm exec web-ext lint --source-dir dist/firefox` performs an optional local manifest and code check. The AMO source archive omits development test media, local profiles, generated files and installed dependencies. Building requires neither a browser account nor signing credentials.

## Functional checks

1. Install in a normal desktop Firefox test profile. Allow access to the example site. Open the [MDN video element example](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video) and play the flower clip, or use an HTTPS page with a plain HTML video you control. The general video flow works without a site account.
2. Right-click the playing video and choose **Download video**. Check that a card appears. Review the file name, quality and size. The selector depends on the sources the player supplies. The extension can check metadata and file headers at this point. Saving the external video requires confirmation.
3. Click **Download** for the test clip and inspect Firefox Downloads. Repeat with **Download video from tab** on a page with a single visible player. For a multi-quality test, use a finite, unencrypted HLS playlist with multiple resolutions. Select a different resolution from the one playing. The optional recording fallback requires playback in the open source tab.
4. Open **Settings** in the queue. Change the preferred quality, reopen the settings and restore the earlier value. On players that replace the native menu, Alt + right-click passes the event through to the site.
5. For the site-specific path, open an Instagram post the test profile can view and is authorized to save. Use the in-page download control or the media menu. On a carousel, compare the current item with the ZIP. Threads requires a separate settings toggle and site access. Access to individual posts depends on the service and may require signing in. The add-on does not issue accounts.

## Layered players in 1.1

A right-click on a video drawn beneath controls may target the controls or a canvas. The isolated document script checks the trusted gesture and the player bounds. When there is no backing video, the command requires a single matching playlist in that frame. Only a confirmed selection can start a download. The playlist checks reject protected and unfinished streams. No keys are requested or derived.

The review archive contains all build inputs. The [full repository](https://github.com/1Choo-Choo/download-on-cue) also contains local test media. In a full checkout with Firefox and OpenSSL, run `node tests/firefox.mjs dist/firefox --menu --web --site-stream --layered` after building. The test uses a disposable Firefox profile and local HTTPS fixtures. No third-party login or commercial content is needed.

## Where to inspect behavior

| Capability | Purpose and limits |
| --- | --- |
| Page access and native menus | Content scripts run at document start in permitted web frames to identify the clicked player, including overlays. Early event handling keeps Firefox’s native menu available. The dedicated Instagram and Threads handlers provide their own controls. The generic player command creates a card only on request. |
| Active tab and scripting | The command inspects the clicked frame and the player’s current source. Player settings are read as data. Clipboard, camera and microphone access are unnecessary. |
| Request observation and response filtering | The background script recognizes media by address and response metadata. It reads bounded copies of selected site responses, including Instagram, enabled Threads and specific player APIs, while passing the original bytes through. See `src/background/firefox.ts`, `src/background/cache.ts` and `src/background/web-video/`. |
| Blocking request access | Selected extension transfers to recognized Bilibili and Pornhub media hosts can carry the originating site's origin and root referrer. The header handler checks the extension background context, pending URL and method. It does not weaken page security headers. |
| Downloads and storage | Firefox saves direct files or locally assembled media. Preferences use Firefox sync storage. Session storage supports limited media matching and transfer status. See `src/stream/` and the [privacy disclosure](privacy.md). |

The manifest declares **browsing activity** and **website content** because the download feature uses site addresses, media links, playback parameters and applicable browser-managed site cookies to request metadata and media from the relevant services.
