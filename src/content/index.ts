import { listenForMediaMenu } from './video-menu';
import { handleShortcut } from './utils/shortcut';
import { handleVideoCoverDownloadBtn } from './button';
import { initStorageCache, storageCache } from './utils/storage';
import { registeredHandlers, type PageHandler } from './handlers';
import { FeedPageHandler } from './homefeed';
import { handleExplore, resetVideos } from './utils/video';
import { identify } from './selection';
import { MediaError } from './utils/media';
import { clearNotices, runAction, retryFromKeyboard } from './utils/status';
import { pageStyles } from './utils/styles';

const controls = 'button[data-downloader="true"]';
const threads = location.host === 'www.threads.com';
const theme = matchMedia('(prefers-color-scheme: dark)');
let activeHandler: PageHandler | undefined;
let route = '';
let scheduled = 0;
let full = false;
const changed = new Set<HTMLElement>();

function enabled() {
    return (!threads || storageCache.settings.setting_enable_threads) &&
        !/^\/p\/[^/]+\/comments\/?$/.test(location.pathname);
}

function removeControls() {
    document.querySelectorAll(controls).forEach(node => node.remove());
}

function scan() {
    scheduled = 0;
    const moved = route !== location.pathname;
    if (moved || !enabled()) {
        route = location.pathname;
        activeHandler = undefined;
        removeControls();
        clearNotices();
        resetVideos();
        pageStyles.clear();
        full = true;
    }
    if (!enabled() || document.hidden) {
        changed.clear();
        return;
    }
    resetVideos(true);
    pageStyles.clear(true);
    const url = new URL(location.href);
    const parts = url.pathname.split('/').filter(Boolean);
    const scheme = getComputedStyle(document.documentElement).colorScheme;
    const dark = scheme === 'dark' || (scheme !== 'light' && theme.matches);
    const color = dark ? 'white' : 'black';
    if (full) {
        document.querySelectorAll<HTMLButtonElement>(controls + ':not([data-video-cover-download])')
            .forEach(button => { button.style.color = color; });
    }
    if (!threads && parts[0] === 'explore') {
        handleExplore();
    } else {
        activeHandler = registeredHandlers.find(handler => handler.match(url, parts));
        const articles = !full && activeHandler instanceof FeedPageHandler ? changed : undefined;
        activeHandler?.process(color, articles);
    }
    changed.clear();
    full = false;
}

function schedule(all = true) {
    full ||= all;
    if (!scheduled) scheduled = window.setTimeout(scan, all ? 65 : 35);
}

function onMutations(records: MutationRecord[]) {
    if (document.hidden) return;
    if (route !== location.pathname) { schedule(); return; }
    if (!enabled()) return;
    for (const record of records) {
        const target = record.target;
        if (!(target instanceof Element) || target.closest('[data-downloader-notice]')) continue;
        if (record.type === 'attributes' || location.pathname !== route) {
            schedule();
            continue;
        }
        if (record.removedNodes.length && activeHandler instanceof FeedPageHandler) {
            const owner = target.closest('article');
            if (owner && !owner.querySelector(controls)) {
                changed.add(owner);
                schedule(false);
            }
        }
        for (const node of record.addedNodes) {
            if (!(node instanceof HTMLElement) && !(node instanceof SVGElement)) continue;
            if (node.matches(controls + ',[data-downloader-notice],a[download]')) continue;
            if (activeHandler instanceof FeedPageHandler) {
                const owner = node.closest('article');
                if (owner) {
                    if (owner.querySelector(controls) && !node.matches('video,img,svg,path') &&
                        !node.querySelector('video,img,svg,path')) continue;
                    changed.add(owner);
                }
                else node.querySelectorAll('article').forEach(article => changed.add(article));
                if (changed.size) schedule(false);
            } else if (node.matches('video,svg,path,img,article,section,main') ||
                node.querySelector('video,svg,img,article,section,main')) {
                schedule();
            }
        }
    }
}

function handleClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>(controls);
    if (!button || !enabled()) return;
    event.preventDefault();
    event.stopPropagation();
    if (route !== location.pathname) {
        schedule();
        return;
    }
    const handler = activeHandler;
    if (!handler) return;
    let selected: ReturnType<typeof identify> | undefined;
    void runAction(button, async () => {
        const now = identify(button);
        if (selected && (!button.isConnected || !enabled() ||
            Object.keys(now).some(k => now[k as keyof typeof now] !== selected?.[k as keyof typeof now]))) {
            throw new MediaError('The media changed. Select it again.');
        }
        selected = now;
        if (button.dataset.videoCoverDownload) return handleVideoCoverDownloadBtn(button.parentElement!);
        return handler.onCustomButtonClick(button);
    });
}

async function init() {
    await initStorageCache();
    listenForMediaMenu(() => !!enabled());
    // Give server-rendered post pages a moment to attach their own controls
    // before inserting siblings into the toolbar.
    if (!threads && document.querySelector('script[type="application/json"]') &&
        /\/(?:p|reel|tv)\//.test(location.pathname)) {
        await new Promise(resolve => setTimeout(resolve, 450));
    }
    // Keep Instagram's own shortcuts from consuming button activation.
    document.addEventListener('keydown', event => {
        if (enabled() && route === location.pathname) handleShortcut(event, storageCache.settings);
        const button = event.target;
        if (!(button instanceof HTMLButtonElement) ||
            !button.matches(controls + ',[data-downloader-notice] button')) return;
        if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
            (event.key !== 'Enter' && event.key !== ' ')) return;
        event.stopPropagation();
        event.preventDefault();
        if (event.repeat) return;
        if (!button.dataset.downloaderRetry) button.click();
        else if (event.isTrusted) retryFromKeyboard(button);
    }, true);
    document.addEventListener('click', handleClick, true);
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync') return;
        const keys = Object.keys(changes).filter(k => changes[k].oldValue !== changes[k].newValue);
        if (keys.some(k => k.startsWith('setting_show_'))) removeControls();
        if (keys.some(k => k.startsWith('setting_enable_video') || k.startsWith('setting_enable_explore'))) resetVideos();
        if (keys.length) schedule();
    });
    const observer = new MutationObserver(onMutations);
    observer.observe(document.body, { childList: true, subtree: true });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
    theme.addEventListener('change', () => schedule());
    window.addEventListener('popstate', () => schedule());
    window.addEventListener('pageshow', () => schedule());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
    // Navigation events cover same-document route changes on newer browsers.
    // Keep a cheap route check for Firefox versions without this API.
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    if (navigation) navigation.addEventListener('currententrychange', () => schedule());
    else setInterval(() => { if (route !== location.pathname && !document.hidden) schedule(); }, 750);
    // Mutations normally handle new posts. A low frequency repair pass only
    // revisits articles missing controls, instead of rewriting an entire feed.
    setInterval(() => {
        if (document.hidden || !enabled()) return;
        if (!(activeHandler instanceof FeedPageHandler)) return schedule();
        for (const article of document.querySelectorAll('article')) {
            if (!article.querySelector(controls)) changed.add(article);
        }
        if (changed.size) schedule(false);
    }, 30000);
    scan();
}

void init();
