# Download on Cue 1.1 validation review

Checked on 20 December 2026 with desktop Firefox 162.0.1 on Windows. The permanent ID, data declarations, host permissions and optional Threads access match 1.0.1. The minimum Firefox version is now 142. The Instagram-specific source and settings schema are unchanged.

## Changes and scope

- The settings build uses Preact’s published sources. The build plugin in `esbuild.config.mjs` removes the unused HTML assignment and rejects raw HTML properties. No linter exclusions were added.
- The native menu checks the clicked player when a control layer covers the video. A player with only a rendered canvas needs one matching HLS or DASH playlist. Addresses are matched within the current frame and page. The command checks for a finished stream and rejects encrypted playlists.
- The regression layout models a Video.js player with a separate picture and controls. The previous ZIP missed the command on this fixture. The 1.1 ZIP passed the same test. The fixture uses generated clips and a local HTTPS server. A full live episode download from Anime Nexus remains unverified. Player changes, access restrictions and missing or expiring media addresses can affect real sites.

## Validation results

| Check | Result |
| --- | --- |
| Automated tests | 236 passed with no failures or skips |
| TypeScript and ESLint | Passed |
| Mozilla web-ext | 0 errors, 0 warnings, 0 notices, including a separate check with warnings treated as errors |
| Dependency audit | Full and production audits reported no known vulnerabilities at the time of testing |
| Reproduction | A clean offline installation from the reviewer source with the frozen lockfile reproduced all 34 packaged files byte for byte |

## Firefox checks

The [test instructions](maintenance.md) use disposable profiles. No credentials, visit history, private pages or third-party videos are required.

- Native menus on processed video, canvas and overlaid MP4 players. Checked HLS with transport streams and fragmented MP4 at both qualities, DASH, audio tracks and duration. Checked that a page change or competing players invalidate an ambiguous selection, encrypted content never requests a key, and opening a card saves no file.
- The queue and settings retained folder and quality choices. Light and dark buttons, scrolled and recycled feed items, and Instagram controls passed.
- The 18 original site fixtures and 12 retest fixtures all saved the selected video with audio. A further 18 file and playlist selections produced the requested resolutions with sound. Controlled YouTube and HLS transfers completed with the source tab and panel closed.
- A separate long-running transfer continued with its source tab and sidebar closed.
- The full Instagram regression suite and general video menu suite passed. The checks include carousel items, ZIP integrity, captions, shortcuts, settings reset, iframe playback and refusals for protected HLS and DASH streams.

## Release archive hashes

| File | SHA-256 |
| --- | --- |
| Download-on-Cue-1.1-Firefox.zip | `530b35cf45b4c96745afa73b8d7cb9d78889ae3c744bbe8543c304c861531858` |
| Download-on-Cue-1.1-Source.zip | `0f222fb4829325c9d2acfeb89da4235c992e2226b7e5ab20b2766e22eb7fa3c5` |

The ZIP is the unsigned upload. Mozilla determines approval and publication separately. See the [release instructions](release/signing.md).

## Earlier 1.0.1 submission

The first listed submission uses the same Gecko ID as the signed 1.0 release. Of 34 files in the Firefox package, 32 matched the original 1.0 ZIP byte for byte. The only differences were the version in `manifest.json` and the version headings in `NOTICE.txt`. The code, permissions, dependencies, appearance and behavior are unchanged.

All 229 automated tests, TypeScript and ESLint passed. The local Mozilla linter returned zero errors and the same two warnings documented below. A clean build of the source archive reproduced all 34 package files byte for byte. Controlled Firefox checks passed for the light and dark action buttons, the native menu after scrolling, the settings and download workflow, and a 1080p download with audio from a 240p player after closing the tab and panel.

| File | SHA-256 |
| --- | --- |
| Download-on-Cue-1.0.1-Firefox.zip | b60cc057676112b33362a9ce583bff35425d0c481ae2524944f92cc70cc667c1 |
| Download-on-Cue-1.0.1-Source.zip | 37da871c2bc65be6a1b54d2e46ed855b12fdf9e0a10bdc61b89340534ab296bb |

## Earlier 1.0 release

Mozilla approved the unlisted build. Firefox 162.0.1 on Windows accepted the signed XPI and retained it after restart. The following notes describe the original pre-signing checks.

Reviewed on 20 December 2026 for desktop Firefox. The local checks below cover the release source and toolchain. A signed XPI and Mozilla's review outcome are separate evidence.

## Release checks

| Area | Result | What to watch |
| --- | --- | --- |
| Identity | The Firefox manifest uses `1.0`. The private Node package uses `1.0.0`. The new Gecko ID separates this release from the temporary 2.8.x fork. | Finish active transfers, export preferences from the old copy, disable it and import the backup in the new copy. Keep the new ID stable for future updates. |
| Compatibility | The declared minimum is desktop Firefox 140. This matches the minimum for built-in data consent. The menu, session storage, response filters and scripting APIs predate that release. Private browsing is disabled. | The minimum is based on API support. Repeat the main download and settings checks on Firefox 140 before claiming tested support for that version. |
| Mozilla linter | `web-ext` 10.10.0 reported **0 errors, 2 warnings and 0 notices**. | One warning concerns Android support for data consent, available there from 142. This release targets desktop only. The other flags Preact's bundled HTML-assignment branch at `popup/index.js:225`. Application components do not pass `dangerouslySetInnerHTML`. Keep this check when updating Preact. |
| Data handling | Required `browsingActivity` and `websiteContent` cover media addresses, player details and the requests used to identify and download media. The [privacy disclosure](release/privacy.md) explains local observations, site requests, cookies, settings and retention. | Include the disclosure with the submission. The general video command can request metadata before final confirmation. Firefox can include relevant destination cookies on direct downloads. |
| Transport and scope | The general downloader checks remote media addresses for HTTPS at selection, metadata and transfer boundaries. HTTP pages may offer HTTPS video. Local loopback is available for test fixtures. Instagram has a dedicated HTTPS check. | Keep request restrictions in place for future providers. Firefox handles subsequent direct-download redirects. Host access can be withheld. Protected content, unavailable formats and server refusals remain limitations. |
| Review package | The build bundles local TypeScript, Preact and media libraries. The original and library notices remain in `public/NOTICE.txt`. | Include readable source, build instructions, `pnpm-lock.yaml` and `pnpm-workspace.yaml` with the submission. Keep profiles, personal reports, tokens and signing secrets out. See [reviewer instructions](release/reviewer-notes.md). |

## Dependencies

Both `pnpm audit --prod` and `pnpm audit` returned **zero known advisories** for the reviewed lock. The full audit counted 451 dependencies, including eight production dependencies. The installed production graph retained its original versions and registry URLs. Advisory databases change, so rerun the checks before each release.

The 2.8.17 development tree had 104 findings, including two critical ones in [shell-quote](https://github.com/advisories/GHSA-w7jw-789q-3m8p) and [cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m). Neither package ships in the extension. The direct development updates are esbuild 0.28.2, ESLint 10.17.0, typescript-eslint 8.76.0 and web-ext 10.10.0. Compatible transitive updates addressed the remaining high-severity findings.

Three scoped overrides address five moderate findings in the validation toolchain. They select minimatch 11.0.19 for multimatch 8 and css-what 8.1.0 for cheerio-select 2.1.0 and css-select 5.2.2. Checks exercised the actual web-ext glob matching, HTML selectors, signing help and Firefox package lint. Remove the overrides when upstream ranges include the fixes. The toolchain still includes deprecated ESLint 9 and whatwg-encoding through web-ext. Check these on the next web-ext update.

## Repeat before signing

Use Node.js 26.7.0 and pnpm 11.25.0. From the full source archive, run the following commands.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm audit --prod
pnpm audit
pnpm run lint
pnpm test
pnpm run build:ff
pnpm exec web-ext lint --source-dir dist/firefox
```

Compare the unpacked Firefox files with an independent clean build. Repeat the native-menu, quality, background download, Instagram ZIP and settings tests on the packaged extension. After signing, verify the returned XPI's ID, version and content and install it in a fresh Firefox profile.

Mozilla documents [valid version numbers](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/version), [data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/), [download cookies](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads/download), [add-on policies](https://extensionworkshop.com/documentation/publish/add-on-policies/) and [source submission](https://extensionworkshop.com/documentation/publish/source-code-submission/).

## Packaged Firefox 1.0 results

Firefox 162.0.1 on Windows passed six controlled browser scenarios. These used a disposable browser profile and local fixtures. They do not establish live support for every site.

- The Download and ZIP icons rendered at 20 pixels in light and dark themes and kept their accessible names. The settings footer and Firefox homepage both use [Download on Cue on GitHub](https://github.com/1Choo-Choo/download-on-cue).
- The Instagram checks covered feed controls, a Reel opened in a new tab, image and video downloads, keyboard shortcuts, cancellation and retry, a 32 MiB ZIP with eight integrity checks, captions and filename settings. Native menu checks covered scrolling and recycled feed posts.
- The settings flow covered compact and full settings, the toolbar and sidebar, and a quality override. A 240p player fixture produced a 1080p file with audio. A separate playlist download finished after closing the source tab and sidebar.

All 229 automated tests, ESLint and TypeScript passed. A clean build of the Mozilla source package reproduced all 34 files of the unsigned Firefox ZIP byte for byte. Compared with the 0.9 manifest, only the version and homepage changed. The 0.9, 2.8.17 and stable 2.5.2 Firefox ZIP hashes stayed unchanged. The 1.0 package is unsigned.

| File | SHA-256 |
| --- | --- |
| Download-on-Cue-1.0-Firefox.zip | d7afa0500b1eee6abd8d8f16e8ebb89c4761ab68b7aaa532780637fa8bcc9585 |
| Download-on-Cue-1.0-Source.zip | 4e8c21e4d3e659e895782f8b43115e4fffadb74184b7fe6dd432d3aced9c374d |
