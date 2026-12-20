# Download on Cue 1.1 for desktop Firefox

This edition requires desktop Firefox 142 or later and runs in normal windows. The signed 1.0 release and listed submissions share the same add-on ID.

## Install or update

The [Download on Cue listing](https://addons.mozilla.org/firefox/addon/download-on-cue/) provides the version Mozilla has approved for public distribution. Check the project link against [the repository](https://github.com/1Choo-Choo/download-on-cue), choose **Add to Firefox** and review Firefox’s prompts. If 1.0 or 1.0.1 is already installed, keep it installed and use **Check for Updates** in the gear menu at `about:addons`. The older temporary 2.8.17 build has a separate identity.

## Move settings from 2.8.17

1. Let active transfers finish. In 2.8.17 open **Settings → Backup → Export settings** and keep the file private. Export before removing the temporary build or restarting Firefox.
2. Disable the old extension once you have a backup. If it is temporary, remove that entry under **about:debugging → This Firefox**. Avoid running both versions on the same page.
3. Install the listed extension as described above once available. For a separately distributed signed XPI, use **Install Add-on From File…** in the gear menu in `about:addons`.
4. In Download on Cue choose **Settings → Backup → Import settings**, review your preferences, and choose **Apply changes**. Restore site access and enable Threads separately if you use it. Reload existing video tabs.
5. Check the installed version in `about:addons`. Firefox manages updates for the listed extension according to your update preferences.

To try the unsigned build temporarily, open `about:debugging#/runtime/this-firefox` and select **Load Temporary Add-on**. Choose **Download-on-Cue-1.1-Firefox.zip** without extracting it. Firefox removes temporary installations on restart. Keep your exported backup.

## Access and privacy

Firefox asks about browsing activity and website content. Download on Cue recognizes media in permitted frames and uses the selected website and its media providers to retrieve available versions and files. There is no developer-operated collection endpoint. Firefox can synchronize preferences if you use Sync. The **License and credits** link on the full settings page includes the privacy disclosure.

The general downloader requires HTTPS for remote media. HTTP pages can still link to HTTPS video. Save only content you have permission to download. Live streams, protected media, site access rules and expired links can limit the available options.

## Save a video from another website

1. Play a video you have permission to save. Right-click the **video itself** and choose **Download video**. By default, Firefox opens the sidebar. The toolbar popup shows the same queue. Simply viewing a page, scrolling a feed or opening either panel leaves the queue alone.
2. Review **Quality and size**. The starting choice follows your preferred quality. You can choose another resolution without changing the player. You can edit the filename and select **Ask where to save**. Even a single quality waits for confirmation.
3. Click **Download**. You can close the popup, sidebar and source tab after a file or playlist download starts. Keep Firefox running. The toolbar badge counts active transfers. Reopen the popup to review progress or press **Ctrl+J** for Firefox Downloads.
4. Use × to remove an item or **Cancel** to stop a transfer. The queue does not resume after a browser restart. Use **Settings** to change defaults for new selections.

For players with controls over the picture, start the episode and right-click its center. On supported canvas players the extension uses the underlying video or a matching playlist. After switching episodes, wait for the new picture to start. When several players compete for a stream, open the episode on its own page. Protected or live streams, and players that expose no usable address, can prevent a download.

**Alt + right-click** lets a player show its own menu. Firefox also offers **Download video from tab** when you right-click a browser tab. Use that option on a page with one visible video. For a feed or an embedded player, right-click the specific video instead.

### Reading the size labels

- **1080p · MP4 · 32 MiB** indicates a known source size. For separate video and audio files the extension adds both sizes. When a playlist lists every byte range, the displayed source size includes the initialization block and media ranges. A portrait video can show its full dimensions.
- **720p · HLS · ≈ 48 MiB** gives an estimate. It uses duration and bitrate, which can vary across the video. A peak rate can overstate the final size.
- **720p · MP4 · ≈ 308 MiB** can appear when RedTube provides the duration and a nominal encoding rate for that file. The estimate may differ from the final size. Two resolutions with the same nominal rate can show the same estimate.
- **Size unknown** means the site has withheld the size and there is no reliable estimate. **Quality unknown** means the resolution could not be established. A site may expose only the currently playing version.
- A completed card shows the saved file size when Firefox supplies it. The final size can change when Firefox combines the tracks or changes the container.

### Record playback

If Firefox offers **Record playback from the beginning**, it records the selected player's picture and audio locally in real time. Keep the video tab open, avoid seeking and leave Firefox running until the recording finishes. The recording is optional.

### Instagram and Threads

Use the in-page controls or native right-click menu to save a photo, video or ZIP. **Download** saves the selected slide. **Download ZIP** saves the available items for that post in order. Try the second slide of a carousel and a Reel lower in the home feed after reloading. In Settings you can edit filename templates, choose whether to include captions in ZIPs and enable shortcuts. Threads uses a separate toggle and site permission.

## Open settings

- In the video queue, select **Settings**. The **Videos** tab opens first. Use **Back to video queue** to return to your popup or sidebar. Filename, quality and save-prompt edits made before opening Settings stay with that queued video.
- On Instagram or Threads, click the toolbar button to open **Instagram & Threads**. The **Backup** tab covers all portable preferences.
- Select **Full settings** to see all sections in one Firefox tab. The same page opens from the extension’s preferences in `about:addons`. It is the easiest place to import a settings file.
- Changes save automatically. Check for **Saved**. Invalid edits show an explanation and leave the saved value intact. Choose **Undo edit** or press Escape in the field to discard an invalid edit.

## Video defaults

These settings apply to **new selections outside Instagram and Threads**. Right-click a video, choose **Download video**, review your choices and click **Download**. Even one available quality requires confirmation.

| Preference | Default | How it works |
| --- | --- | --- |
| Preferred quality | Best available | Keep the provider’s first choice or choose a target of 2160p, 1440p, 1080p, 720p, 480p or 360p. The initial choice uses the highest known height at or below the target. If every height is higher, the nearest higher one is selected. Unknown heights keep the original order when no resolution is known. All choices stay available. |
| Downloads subfolder | Blank | For example, enter `Travel` to suggest a folder inside Firefox’s download directory. Use one folder name of up to 80 characters. Leave it blank to use the normal location. Full paths, path separators and reserved device names are rejected. |
| Ask where to save | Off | Turn on to request a file picker by default. You can change this on each card, including a playback recording. Firefox may still ask based on its own download settings. |
| Open the sidebar on selection | On | Turn off to review new videos from the toolbar. With the queue closed, open it within ten minutes to keep your pending selection. The badge can show how many are waiting. Active transfers and failures take priority. |
| Show video thumbnails | On | Turn off to skip frame capture for future selections. Existing cards keep their previews until removed. |

The five defaults use Firefox extension sync storage. Edits to an individual queued video stay in memory. Queued videos, thumbnails and website test notes are excluded from settings exports.

## Backup and restore

Use **Backup → Export settings** to save `Download-on-Cue-settings.json`. It contains the 13 portable Instagram preferences plus the five video defaults. Your folder name and filename templates are included, so keep your copy private. The file excludes site permissions, Threads activation, account data and download history.

**Import settings** accepts a 2.8.13 backup and preserves the five video defaults when restoring those older files. Check each proposed change before choosing **Apply changes**. **Reset preferences** also shows a preview. Choose **Confirm reset** to restore the 18 defaults, or **Cancel** to keep everything. If a setting changes in another view while reviewing, start the review again.

## Rollback

Keep the 2.8.17 test ZIP and your settings backup for the previous feature set. The unchanged stable 2.5.2 archive remains available for the original Instagram downloader. It predates settings import and the general video queue.
