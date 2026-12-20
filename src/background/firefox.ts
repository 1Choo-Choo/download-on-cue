import {
    CONFIG_LIST,
    DEFAULT_DATETIME_FORMAT,
    DEFAULT_FILENAME_FORMAT,
    MESSAGE_OPEN_URL
} from '../constants';
import { phPlaylist } from '../shared/ph-media';
import { registerPlaylistHeaders } from './web-video/playlist';
import { observeMedia } from './web-video/detect';
import { connectStream, forgetPlayer } from './web-video/jobs';
import { connectArchive } from './archive';
import { readCache, removeCache, storeResponse } from './cache';

import { registerMediaMenu } from './video-menu';

const instagram = 'https://www.instagram.com';
const threads = 'https://www.threads.com';
const legacy = ['stories_user_ids', 'id_to_username_map', 'reels', 'reels_media', 'stories_reels_media',
    'reels_edges_data', 'profile_reels_edges_data', 'highlights_data', 'threads', 'user_profile_pic_url'];

observeMedia();
registerPlaylistHeaders();
let threadsEnabled = false;
registerMediaMenu(instagram, threads, () => threadsEnabled);
let generation = 0;
function setThreads(enabled: boolean) {
    generation++;
    threadsEnabled = enabled;
    if (!enabled) void removeCache().catch(() => {});
}
browser.storage.onChanged.addListener((changes, area) => {
    if (area==='session' && changes.videoTransfers) {
        const n=changes.videoTransfers.newValue?.count;
        const waiting=changes.videoTransfers.newValue?.waiting;
        const name=browser.runtime.getManifest().name;
        const suffix=n ? ' · '+n+' active' : waiting ? ' · '+waiting+' to review' : '';
        void browser.action.setTitle({ title:name+suffix });
    }
    if (area === 'sync' && changes.setting_enable_threads) setThreads(changes.setting_enable_threads.newValue === true);
});
browser.storage.sync.get('setting_enable_threads').then(settings => {
    if (!generation) setThreads(settings.setting_enable_threads === true);
});
browser.tabs.onRemoved.addListener(tab => { forgetPlayer(tab); void removeCache(tab).catch(() => {}); });

browser.runtime.onInstalled.addListener(async () => {
    await browser.storage.local.remove(legacy);
    // 1. Initialize default settings
    const result = await browser.storage.sync.get(CONFIG_LIST);
    const defaults: Record<string, any> = {
        setting_enable_threads: false,
        setting_format_filename: DEFAULT_FILENAME_FORMAT,
        setting_format_datetime: DEFAULT_DATETIME_FORMAT,
        setting_include_caption: true,
        setting_quality_fallback: false,
        setting_download_key: '',
        setting_zip_key: '',
    };

    const updates: Record<string, any> = {};
    CONFIG_LIST.forEach((i) => {
        if (result[i] === undefined) {
            updates[i] = defaults[i] ?? true;
        }
    });

    if (Object.keys(updates).length > 0) {
        await browser.storage.sync.set(updates);
    }

    // 2. Check permissions (Firefox specific)
    if (
        !(await browser.permissions.contains({
            origins: [instagram + '/*'],
        }))
    ) {
        await browser.runtime.openOptionsPage();
    }
});

// Pass the original bytes straight through. A malformed or oversized
// response must never hold up Instagram or change the page response.
function observe(details: browser.webRequest._OnBeforeRequestDetails, isThreads: boolean) {
    const filter = browser.webRequest.filterResponseData(details.requestId);
    const decoder = new TextDecoder();
    const epoch = generation;
    let text = '';
    let size = 0;
    const disabled = () => isThreads && (!threadsEnabled || epoch !== generation);
    filter.ondata = event => {
        size += event.data.byteLength;
        const stop = disabled() || size > 8 * 1024 * 1024;
        if (!stop) text += decoder.decode(event.data, { stream: true });
        filter.write(event.data);
        if (stop) {
            text = '';
            filter.disconnect();
        }
    };
    filter.onerror = () => { text = ''; };
    filter.onstop = () => {
        filter.close();
        if (disabled()) return;
        text += decoder.decode();
        for (const chunk of text.split(/^\s*for\s*\(;;\);\s*/m)) {
            if (!chunk.trim()) continue;
            try {
                void storeResponse(details.tabId, isThreads, JSON.parse(chunk))?.catch(() => {});
            } catch { /* Ignore non-JSON responses and unsupported layouts. */ }
        }
    };
}

browser.webRequest.onBeforeRequest.addListener(
    details => {
        if (details.incognito || details.tabId < 0) return;
        const { origin, pathname } = new URL(details.url);
        const isThreads = origin === threads;
        if (isThreads && !threadsEnabled) return;
        const paths = isThreads ? ['/graphql/query', '/ajax/route-definition/']
            : ['/api/graphql', '/graphql/query', '/ajax/bulk-route-definitions/'];
        const feed = !isThreads && details.method === 'GET' && pathname === '/api/v1/feed/reels_media/';
        if (!feed && (details.method !== 'POST' || !paths.includes(pathname))) return;
        try {
            observe(details, isThreads);
        } catch { /* Some requests cannot be filtered. Keep normal page behavior. */ }
    },
    { urls: [instagram + '/*', threads + '/*'] },
    ['blocking']
);

// Forward only completed playlist URLs to the originating player frame.
// No request headers, response bodies or persistent browsing records.
browser.webRequest.onCompleted?.addListener(details => {
    if (details.incognito || details.tabId < 0 || details.frameId < 0 || details.statusCode !== 200 ||
        !phPlaylist(details.url) || !details.documentUrl || !/^https:\/\/([\w-]+\.)*pornhub\.(?:com|org)\//i.test(details.documentUrl)) return;
    void browser.tabs.sendMessage(details.tabId, {
        type: 'observed-playlist', url: details.url, page: details.documentUrl.split('#')[0]
    }, { frameId: details.frameId }).catch(() => {});
}, { urls: ['https://*.phncdn.com/hls/*.m3u8*','https://*.phncdn.com/*/hls/*.m3u8*'] });

browser.runtime.onConnect.addListener(port => {
    if (!connectStream(port)) connectArchive(port, () => threadsEnabled);
});

browser.runtime.onMessage.addListener(async (message, sender) => {
    if (sender.tab?.incognito || sender.tab?.id === undefined || !sender.url) return;
    const origin = new URL(sender.url).origin;
    if (origin !== instagram && (origin !== threads || !threadsEnabled)) return;
    const { type, data } = message;
    switch (type) {
        case 'get_media_cache':
            return readCache(sender.tab.id, data, origin === threads, message.code);
        case MESSAGE_OPEN_URL:
            if (typeof data !== 'string' || !data.startsWith('https://')) return;
            await browser.tabs.create({ url: data, index: sender.tab!.index + 1 });
            break;
    }
});
