# Maintaining Download on Cue

Use the [build instructions](../README.md) and keep the release ID in `src/manifest.firefox.json` stable. Version 1.0 is a new add-on. The 2.8.x temporary identity and the 2.5.2 stable rollback are separate. The private package uses three SemVer components. A trailing zero patch is omitted in the generated Firefox version.

## Code organization

The player-specific logic now sits under `src/content/web-video`. Entry points remain in `src/content`, with their generated Firefox file names unchanged. The dispatcher in `site-sources.ts` selects an adapter and verifies that the current player still matches. The modules under `providers` separate player schemas from this routing. Keep shared URL checks and types in `src/shared` so the background and the page can share them without importing one another's code.

When extending the downloader, retain the clicked player, reject ambiguous matches, handle expiring metadata and avoid guessing unlisted formats. Check an alternate quality with audio and repeat after closing the source tab. The native command prepares the queue, and confirmation starts the general download. Preserve the separate Instagram controls.

## Repeatable checks

```sh
pnpm run lint
pnpm test
pnpm run package:ff
node tests/firefox.mjs dist/firefox --icons
node tests/firefox.mjs dist/firefox --menu --scroll
node tests/firefox.mjs dist/firefox --menu --web --settings-flow
node tests/firefox.mjs dist/firefox --menu --web --site-stream --layered
node tests/firefox.mjs dist/firefox --menu --web --site-stream --ph-ladder
node tests/firefox.mjs dist/firefox --menu --web --site-stream --feedback
node tests/firefox.mjs dist/firefox --menu --web --site-stream --retests
node tests/firefox.mjs dist/firefox --menu --web --quality
node tests/firefox.mjs dist/firefox --menu --web --detached
node tests/firefox.mjs dist/firefox
```

You can replace the first argument with the actual Firefox ZIP. Tests create a disposable profile under `dist` and use local fixtures. Set `FIREFOX_BIN` for installations outside the default Windows location. Run browser cases sequentially on constrained machines. The browser suite may leave its disposable profiles in that directory. Never package them. The full developer archive includes controlled media, tests and maintenance notes. The much smaller Mozilla source ZIP contains the exact build inputs and reviewer notes.

## Release checks

Review [validation](validation.md) and [signing](release/signing.md) before submitting a version. Never rename the unsigned ZIP to XPI to imply a signature. The browser must accept the signed add-on without any signature preferences being disabled.

Archived compatibility reports and personal test notes are kept outside this repository. The controlled tests do not certify current live support for every domain.
