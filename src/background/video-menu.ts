import { createWebItem, webItem, tabItem, webCommand, webOverlay, downloadWebVideo } from './web-video/menu';
import { getVideoPreferences, normalizeVideoPreferences, VIDEO_DEFAULTS } from '../shared/video-preferences';

// sidebarAction.open must run inside the native click. Read once when the
// background wakes, then follow sync edits without delaying player selection.
function menuPreferences() {
    const prefs = { ...VIDEO_DEFAULTS };
    if (!browser.storage?.sync) return prefs;
    const keys = ['setting_web_sidebar', 'setting_web_previews'] as const;
    const changed = new Set<string>();
    // Do not capture a frame until we know the user's preference.
    prefs.setting_web_previews = false;
    browser.storage.onChanged?.addListener((updates, area) => {
        if (area !== 'sync') return;
        for (const key of keys) {
            if (!updates[key]) continue;
            changed.add(key);
            prefs[key] = normalizeVideoPreferences({ [key]: updates[key].newValue })[key];
        }
    });
    void getVideoPreferences().then(saved => {
        for (const key of keys) if (!changed.has(key)) prefs[key] = saved[key];
    });
    return prefs;
}

const menuId = 'instagram-downloader';
const feedMenu = 'feed-menu';
const frameMenu = 'player-frame';

export function registerMediaMenu(instagram: string, threads: string, threadsEnabled: () => boolean) {
    const menus = browser.menus;
    if (!menus?.onShown) return;
    const preferences = menuPreferences();
    browser.runtime.onInstalled.addListener(() => {
        // Firefox builds its ordinary page menu synchronously. Keep the feed
        // submenu present even when there is no DOM target or onShown reply.
        const feedPages = ['/', '/*/feed', '/*/feed/'].flatMap(path =>
            [instagram + path, instagram + path + '?*']);
        const create = (id: string, title: string, feed: boolean, parentId?: string) => menus.create({
            id, title, parentId, visible: feed || !!parentId,
            // Firefox can classify a <video> as audio while it has no picture dimensions.
            contexts: feed ? ['all'] : ['video', 'page', 'image', 'link'],
            viewTypes: ['tab'],
            documentUrlPatterns: feed ? feedPages : [instagram + '/*', threads + '/*'],
        });
        createWebItem(menus);
        create(feedMenu, 'Instagram Downloader', true);
        create('feed-media', 'Download video', true, feedMenu);
        create('feed-zip', 'Download ZIP', true, feedMenu);
        create(menuId, 'Instagram Downloader', false);
        create('save-media', 'Download image', false, menuId);
        create('save-zip', 'Download ZIP', false, menuId);
        // Firefox matches documentUrlPatterns against the inner document for
        // frame clicks. Reveal this group only after the top-level feed confirms
        // a unique video under the frame. Never inject or message a subframe.
        const frameItem = (id: string, title: string, parentId?: string) => menus.create({
            id, title, parentId, visible: !!parentId, contexts: ['frame'], viewTypes: ['tab'],
        });
        frameItem(frameMenu, 'Instagram Downloader');
        frameItem('frame-media', 'Download video', frameMenu);
        frameItem('frame-zip', 'Download ZIP', frameMenu);
    });

    function isFeed(url?: string) {
        return !!url?.startsWith(instagram + '/') && /^\/(?:[^/]+\/feed\/?)?$/.test(new URL(url).pathname);
    }
    const send = async (type: string, info: {pageUrl?: string; frameId?: number; targetElementId?: number},
        tab?: browser.tabs.Tab) => {
        if (tab?.id == null || tab.incognito) return false;
        if (info.frameId) {
            if (!isFeed(tab.url) || !type.startsWith('frame-')) return false;
            try {
                return await browser.tabs.sendMessage(tab.id, { type, targetId: info.frameId }, { frameId: 0 });
            } catch { return false; }
        }
        if (type.startsWith('frame-')) return false;
        const feed = isFeed(info.pageUrl);
        if (feed !== type.startsWith('feed-') || (!feed && info.targetElementId == null)) return false;
        if (!info.pageUrl?.startsWith(instagram + '/') &&
            !(threadsEnabled() && info.pageUrl?.startsWith(threads + '/'))) return false;
        try {
            return await browser.tabs.sendMessage(tab.id, { type, targetId: info.targetElementId ?? null }, { frameId: 0 });
        } catch { return false; }
    };

    let generation = 0;
    let showing: string | undefined;
    let photo = false;
    menus.onShown.addListener(async (info, tab) => {
        const current = ++generation;
        const registered = info.menuIds?.includes(feedMenu);
        const inFrame = !!info.contexts?.includes('frame');
        const feedPage = isFeed(info.pageUrl);
        const command = !registered && (webCommand(info, tab) ||
            (info.contexts?.length && !feedPage && await webOverlay(info, tab) && webItem));
        if (current !== generation) return;
        if (command) {
            showing = command;
            await menus.update(command, { visible: true });
            if (current === generation) await menus.refresh();
            return;
        }
        if (inFrame) {
            if (!isFeed(tab?.url) || tab?.incognito) return;
            const match = await send('frame-probe', info, tab);
            if (current !== generation) return;
            if (match !== 'video' || registered) return;
            showing = frameMenu;
            await menus.update(frameMenu, { visible: true });
            if (current === generation) await menus.refresh();
            return;
        }
        if (feedPage || registered) {
            // A feed probe can change the label, never the visibility.
            const kind = await send('feed-probe', info, tab);
            if (current !== generation) return;
            if (kind !== 'image') {
                if (!registered) await menus.refresh();
                return;
            }
            photo = true;
            await menus.update('feed-media', { title: 'Download image' });
            if (current === generation) await menus.refresh();
            return;
        }
        const show = await send('probe-media', info, tab);
        if (current !== generation || (show !== 'video' && show !== 'image')) return;
        await menus.update('save-media', { title: 'Download ' + show });
        if (current !== generation) return;
        showing = menuId;
        await menus.update(menuId, { visible: true });
        if (current === generation) await menus.refresh();
    });
    menus.onHidden.addListener(() => {
        generation++;
        if (photo) void menus.update('feed-media', { title: 'Download video' });
        if (showing) void menus.update(showing, { visible: false });
        showing = undefined;
        photo = false;
    });
    menus.onClicked.addListener((info, tab) => {
        const id = info.menuItemId;
        if (id === webItem || id === tabItem) {
            // Start resolving the element before the sidebar resizes a
            // responsive page. Both calls stay in this native user gesture.
            void downloadWebVideo(info, tab, preferences.setting_web_previews);
            if (preferences.setting_web_sidebar) void browser.sidebarAction?.open().catch(()=>{});
            return;
        }
        if (info.frameId && (id === 'frame-media' || id === 'frame-zip' || id === 'feed-media' || id === 'feed-zip')) {
            void send(id.endsWith('-zip') ? 'frame-zip' : 'frame-media', info, tab);
            return;
        }
        if (id === 'save-media' || id === 'save-zip' || id === 'feed-media' || id === 'feed-zip') {
            void send(id, info, tab);
        }
    });
}
