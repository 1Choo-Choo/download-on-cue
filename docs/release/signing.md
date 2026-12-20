# Mozilla signing for Download on Cue 1.0

## Submission files

This procedure uses **unlisted self-distribution** on [Mozilla’s Add-ons Developer Hub](https://addons.mozilla.org/developers/). It requests a signature without creating a public listing. Mozilla receives the software and its source and may review the add-on during or after signing. See [Mozilla’s signing overview](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/).

| File | Use |
| --- | --- |
| `Download-on-Cue-1.0-Firefox.zip` | Upload this unsigned Firefox package in the extension file field. Its root contains `manifest.json`. |
| `Download-on-Cue-1.0-Source.zip` | Attach this matching human-readable source package for Mozilla reviewers. |
| [Reviewer notes](reviewer-notes.md) and [privacy disclosure](privacy.md) | Included in the source package. Use the notes if Mozilla requests testing information. |
| Signed `.xpi` | Obtain this from Mozilla once the submission is signed. Keep the file bytes unchanged. |

## Before submission

1. [Rebuild the extension](reviewer-notes.md#reproduce-the-firefox-files) and verify that the uncompressed files match the Firefox ZIP. Use the same source and build for both archives. The extension is compiled from TypeScript and styles, so include source on every submission. See [Mozilla’s source instructions](https://extensionworkshop.com/documentation/publish/source-code-submission/).
2. Check the packaged manifest for **Download on Cue**, version **1.0**, desktop Firefox **140.0** or later, and the new fork ID `{a13a10c5-602e-4672-82d0-56a779e5e012}`. It declares `browsingActivity` and `websiteContent` as required under Firefox’s [built-in data consent system](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/).
3. Check **My Add-ons** for an existing entry under this ID. If version 1.0 is already pending or signed, open that submission. The [Firefox version rules](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/version) treat 1.0 and 1.0.0 as equal. Keep the same new fork ID for subsequent releases and increment the version.
4. Keep profiles, API keys, settings exports, account details and user reports out of both archives. Read the [Add-on Policies](https://extensionworkshop.com/documentation/publish/add-on-policies/) and the agreement presented by Mozilla. The account holder handles sign-in, verification and acceptance of terms.

## Submit in the Developer Hub

1. For the first submission under this ID, start [Submit a New Add-on](https://addons.mozilla.org/developers/addon/submit/) and choose **On your own**. For a subsequent release use the existing add-on’s version page.
2. Upload **Download-on-Cue-1.0-Firefox.zip**. Resolve errors and review warnings. Choose Firefox for desktop only.
3. When asked whether source is required, choose **Yes** and attach **Download-on-Cue-1.0-Source.zip**. The unlisted flow may proceed directly to submission when you continue. Confirm the ID, version, channel and both filenames first.
4. Continue and record the status. If the status is pending, use **My Submissions** to check it. When signed, open the version in **My Add-ons** and save the file link as an XPI. Mozilla documents this flow under [Self-distribution](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/#self-distribution).
5. Save the XPI’s SHA-256 with the release record. A local lint result, renamed ZIP or submission confirmation cannot establish that an XPI has been signed.

## Verify and migrate

Use a clean desktop Firefox profile with normal signature checks. Open `about:addons`, choose the gear menu and **Install Add-on From File…**, then select the XPI. Confirm the displayed permissions and version. Restart Firefox and check that the extension remains enabled. Repeat the [functional checks](reviewer-notes.md#functional-checks). See [Mozilla’s installation instructions](https://extensionworkshop.com/documentation/publish/install-self-distributed/).

The temporary 2.8.x builds use a different ID. To migrate, finish running transfers, export preferences from **Backup** and remove the temporary copy before installing the signed build. Import the settings file and regrant site permissions as needed. Avoid running both builds together. The package has no custom update server configured. For a future manual update, use the next signed XPI with the same release ID and a higher version.

## Alternative for an automated release

Use this route only **instead of** the Developer Hub upload for a version. Running the command submits to Mozilla. It requires the add-on owner’s AMO API credentials supplied through a secure environment. Do not put secret values in source, shell history, logs or chat. The documented [web-ext signing command](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/#web-ext-sign) reads `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`.

From a clean source directory after the matching build, put the original source ZIP in its parent directory. Use the project’s pinned web-ext version with the normal Mozilla production endpoint.

```sh
pnpm exec web-ext sign --channel unlisted --source-dir dist/firefox --artifacts-dir signed --upload-source-code ../Download-on-Cue-1.0-Source.zip --amo-metadata docs/release/amo-metadata.json --no-config-discovery --no-input
```

If the command times out or source upload fails, check the existing version in the Developer Hub before retrying. The version might already exist. Confirm that the source is attached and that the final file is signed before distributing it.
