# Firefox release instructions for Download on Cue 1.1

Version 1.0 was signed for self-distribution. The first public submission used 1.0.1. Submit 1.1 under the same permanent add-on ID, `{a13a10c5-602e-4672-82d0-56a779e5e012}`. Keep the original release available to users. Mozilla handles the listing and signs each accepted version.

## Build and review

1. Follow the [build instructions](../../README.md) and run `pnpm run package:ff` to create the unsigned ZIP. Check the generated manifest for version 1.1, a desktop minimum of Firefox 142, the permanent ID and the existing permissions.
2. For the reviewer package, include the source, public assets, license, lockfile, pnpm workspace, build configuration, README and release documentation. Exclude build outputs, installed dependencies, browser profiles, settings exports, credentials and private reports.
3. Rebuild the [reviewer source](reviewer-notes.md) in a clean directory. Compare the uncompressed files with the unsigned package and run the tests from the full checkout. Verify that all changed files are accounted for.
4. Review [Mozilla’s submission instructions](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/) and [add-on policies](https://extensionworkshop.com/documentation/publish/add-on-policies/).

## Submit through the Developer Hub

1. In [My Add-ons](https://addons.mozilla.org/developers/addons), open **Download on Cue** and check whether 1.1 already exists. If it does, review that submission before taking further action.
2. From **Manage Status & Versions**, choose **Upload a New Version** and **On this site**. Keep the existing add-on identity.
3. Upload `Download-on-Cue-1.1-Firefox.zip` and review the validation result. Target desktop Firefox only.
4. Select **Yes** for source and attach `Download-on-Cue-1.1-Source.zip`. Supply the build and functional checks from the reviewer notes.
5. Check that the listing accurately describes site access, local processing, limitations and the [privacy policy](privacy.md). Use the [repository](https://github.com/1Choo-Choo/download-on-cue) for the homepage and [GitHub Issues](https://github.com/1Choo-Choo/download-on-cue/issues) for support.
6. Check the Developer Hub for reviewer requests. A submission confirmation records receipt. Verify the public page and signed file separately when approved.

## Check the public release

Download the approved XPI from Mozilla and compare each payload file with the locally verified package. Check the ID, version, permissions and the manifest values after accounting for formatting. Use a clean Firefox profile with normal signature checks for a permanent install and restart. Check that the same profile can update from 1.0 and retain settings. Use a new, higher version number for subsequent submissions.
