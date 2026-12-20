# Download on Cue 1.1

[Project on GitHub](https://github.com/1Choo-Choo/download-on-cue) · [Privacy](docs/release/privacy.md) · [License](LICENSE)

Download on Cue is a desktop Firefox extension. Right-click a video you have permission to save, check the available qualities in the queue and confirm the download. Instagram has dedicated image, video and ZIP controls. Optional Threads support adds in-page downloads. The extension operates in normal browser windows and uses no native helper.

## Firefox distribution

Version 1.1 requires desktop Firefox 142 or later. It retains the add-on ID and permissions used by 1.0 and 1.0.1. The [Firefox Add-ons listing](https://addons.mozilla.org/firefox/addon/download-on-cue/) offers the latest version approved by Mozilla. Report problems on [GitHub Issues](https://github.com/1Choo-Choo/download-on-cue/issues). Remove private links, account details and tokens before posting.

## Try the extension

Build the unsigned ZIP with `pnpm run package:ff` after the dependency installation below. In Firefox, open `about:debugging#/runtime/this-firefox`, select **Load Temporary Add-on** and choose the ZIP in `dist/packages`. Firefox removes temporary add-ons on restart. Export settings first if switching from an older test build.

- On Instagram, use the down arrow to save one item and the zipper to download the post as a ZIP where available.
- On other sites, choose **Download video** from the right-click menu. Review the quality and size in the toolbar or sidebar before you confirm. Available qualities depend on the player and the streams it provides.
- For a player that draws video on a canvas, start playback and right-click the picture. The extension can use an associated video element or a matching, unencrypted on-demand playlist. It skips ambiguous canvas selections and does not decrypt protected streams.
- Use **Settings** to manage optional site access. Recording requires the original tab to stay open.

## Mozilla review

- [Reviewer notes and functional tests](docs/release/reviewer-notes.md)
- [Privacy disclosure](docs/release/privacy.md)
- [Firefox release instructions](docs/release/signing.md)
- [License](LICENSE) and [attribution](public/NOTICE.txt)

## Reproduce the Firefox build

Use Node.js 26.7.0 and pnpm 11.25.0. In a fresh folder containing this README and the lockfile, run the following commands. The dependency overrides are recorded in `pnpm-workspace.yaml`.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build:ff
pnpm run lint:ff
```

Compare the uncompressed files under `dist/firefox` to the submitted add-on ZIP. The Node package uses version 1.1.0 and the Firefox manifest uses 1.1. The build uses Preact’s published source and disables its raw HTML rendering branch for the settings UI. The optional `pnpm run package:ff` command builds and validates an unsigned ZIP in `dist/packages`. These commands never submit the extension.

## Source map

- `src/content/` contains the Firefox entry points, native menu handling and Instagram and Threads features. The player readers and individual site modules live under `src/content/web-video/` and its `providers/` directory.
- `src/background/web-video/` coordinates discovery, preparation of quality options and jobs. The Instagram cache and ZIP writer are separate modules in `src/background/`.
- `src/shared/` holds player and transfer types, address checks, preferences and reusable parsers.
- `src/stream/` handles the queue, playlists, file assembly and local recording. `src/popup/` contains the settings interface.
- `public/` contains the static resources, license notices and HTML. The build adds the privacy disclosure to the installed credits file.
- The Mozilla source package contains the build inputs. The repository and developer archive also include automated tests, local test media and maintenance notes. Run `pnpm test` and `pnpm run lint` in a full checkout.

This is an independent fork of [TheKonka’s Instagram Downloader](https://github.com/TheKonka/instagram-download-browser-extension/tree/8032a19deabde7c9eafd3c04eb5d0488cebc6467). The Firefox release has its own UUID. Keep it stable for subsequent releases.
