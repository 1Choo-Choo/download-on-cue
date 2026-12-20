# Download on Cue 1.1 privacy disclosure

Download on Cue helps you save media you are allowed to download. It processes media information in Firefox and contacts the relevant websites, player services and media servers. The extension has no developer-operated collection service, advertising, analytics or external conversion service. It runs in normal Firefox windows only.

## Why Firefox asks for access

The extension requests access to web pages because the player, embedded frames and media servers can belong to different sites. In permitted frames it looks for video players, identifies the media beneath a right-click and observes media addresses, response types and sizes. It does this while pages load, before you choose a download. For layered players it can match a canvas to its underlying video or to a recent playlist in the same frame. This matching uses the page layout and media addresses. It does not read pixels from the site’s canvas. A page visit alone does not add a video to the queue.

On supported services it also reads limited copies of selected playback or post responses. These can contain account names, post identifiers, captions, timestamps, media addresses, image information and available formats. This lets the extension match the clicked post or player. Threads support has a separate switch and site permission.

## What leaves the browser

Firefox asks for two data categories at installation.

| Category | What the extension uses it for |
| --- | --- |
| Browsing activity | The selected site, media and post addresses, domains and clip identifiers let the extension request the appropriate files and playback details. Some media servers require the source site’s origin or root address. |
| Website content | Player settings, media links, stream parameters and relevant request headers let the extension check available formats and retrieve the selected file. Links may contain temporary tokens. Firefox can include site cookies on same-site Instagram lookups and direct downloads. |

Choosing **Download video** can contact the site and its media providers before you click **Download**. It can request a public player page, a quality list, a playlist, file headers or small portions of a file to estimate its size or resolution. For example, a YouTube selection can send the video ID to YouTube and use its player configuration for requests to Google Video. A direct media link or playlist can point to a different provider from the page you visited.

When you confirm a general video download, Firefox requests the selected media. Instagram and enabled Threads controls can save or open media immediately. As with normal web requests, the recipient can see your network address and the requested resource. Each recipient applies its own retention policy. The extension does not ask for your account password or send your browsing history to the developer.

## What remains on your device

- **Temporary media data.** The extension keeps recent media and playlist addresses for matching in page or background memory. Depending on the player, these observations are used for up to two hours. Instagram and Threads also use a tab-specific session cache with ten-minute entries. Expired entries are discarded on subsequent access. Closing a source tab clears its tab-specific cache.
- **Queue.** A card may include the site, page title, chosen filename, quality, size, progress and a small image captured from the video. The preview stays with the card in memory. The session transfer summary contains counts, progress and update time. Pending selections and failures expire after about ten minutes with both queue views closed. Active downloads can continue after the source tab closes.
- **Recording and assembly.** If offered and explicitly selected, recording saves the selected player’s picture and audio in real time. It requires the source tab to stay open. It does not use your microphone, camera or screen. Firefox may use temporary extension storage to assemble a file. Cleanup runs at the end of the job. A crash can leave working files until a later job cleans up expired directories.
- **Saved media.** Files, optional captions, ZIP archives and Firefox download history can reveal what you saved. Removing a queue card or uninstalling the extension leaves your downloaded files in place. Manage history in Firefox Downloads and delete saved files separately.

## Preferences and control

Preferences such as filename templates, shortcuts, the preferred quality and the downloads folder name use Firefox extension sync storage. Firefox can synchronize these settings through your Mozilla account if you enable [Add-ons in Firefox Sync](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/sync). Queue entries and media are excluded from settings sync and backup. Keep exported settings files private because they include your templates and folder name.

Use **Settings** to turn off future thumbnails, change video preferences or disable Threads. You can cancel active jobs and remove queued items. To stop all extension activity, disable or remove Download on Cue in `about:addons`. Revoking site access can prevent player detection and downloads on the affected site.
