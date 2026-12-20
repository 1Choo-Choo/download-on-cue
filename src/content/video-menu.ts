import { act, identify } from './selection';
import { MediaError } from './utils/media';
import { runAction } from './utils/status';

// Instagram can put the feed player and its click layer in sibling trees.
// A video with pointer-events:none never appears in elementsFromPoint.
function feedVideoAt(target: Element, x: number, y: number) {
    const article = target.closest('article');
    if (!article || !onFeed()) return;
    const slide = target.closest('li');
    const dialog = target.closest('[role="dialog"]');
    const layer = target.closest('button,[role="button"]') || (target instanceof HTMLImageElement ? target : null);
    if (target.closest('header,[role="toolbar"],[role="slider"],[role="textbox"]')) return;
    const videos = [...article.querySelectorAll('video')].filter(video => {
        if (video.closest('article') !== article || video.closest('[role="dialog"]') !== dialog ||
            (slide && video.closest('li') !== slide) || video.closest('[hidden],[inert]')) return false;
        const rect = video.getBoundingClientRect();
        if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return false;
        if (video.checkVisibility && !video.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        // Full-size play layers are part of the player. Mute, like, avatars
        // and other small controls keep their own context menus.
        if (layer) {
            const r = layer.getBoundingClientRect();
            if (r.width < rect.width * 0.75 || r.height < rect.height * 0.75) return false;
        }
        // Neighbouring carousel videos can extend beyond a clipped wrapper.
        for (let node = video.parentElement; node && node !== article; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.visibility === 'hidden' || style.opacity === '0') return false;
            if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
            const bounds = node.getBoundingClientRect();
            if (style.overflowX !== 'visible' && (x < bounds.left || x >= bounds.right)) return false;
            if (style.overflowY !== 'visible' && (y < bounds.top || y >= bounds.bottom)) return false;
        }
        return true;
    });
    return videos.length === 1 ? videos[0] : undefined;
}

// A player layer can be mounted outside the article. Match its footprint
// to a single player in the post immediately underneath, never across dialogs.
function detachedFeedVideo(target: Element, x: number, y: number) {
    if (!onFeed() || target.closest('article,header,nav,button,footer,[role="dialog"],[aria-modal="true"],[role="menu"]') ||
        target.matches('body,main,html,img')) return;
    const layer = target.getBoundingClientRect();
    if (layer.width < 96 || layer.height < 80) return;
    const hits = document.elementsFromPoint(x, y);
    if (hits.some(node => node.matches('[role="dialog"],[aria-modal="true"]'))) return;
    const articles = hits.filter(node => node.matches('article'));
    if (articles.length !== 1) return;
    const video = feedVideoAt(articles[0], x, y);
    if (!video) return;
    const player = video.getBoundingClientRect();
    const overlap = (Math.min(layer.right, player.right) - Math.max(layer.left, player.left)) *
        (Math.min(layer.bottom, player.bottom) - Math.max(layer.top, player.top));
    if (overlap >= 0.7 * Math.max(player.width * player.height, layer.width * layer.height)) return video;
}

function mediaAt(target: Element, x: number, y: number) {
    if (target.closest('button[data-downloader],input,textarea,[contenteditable="true"],[role="menu"],[role="menuitem"]')) return;
    if (target instanceof HTMLVideoElement) return target;
    const player = feedVideoAt(target, x, y) || detachedFeedVideo(target, x, y);
    if (player) return player;
    if (target instanceof HTMLImageElement) return target;
    if (target.closest('button')) return;
    const scope = 'article,[role="dialog"],[data-pressable-container],main';
    const slide = target.closest('li');
    const samePost = (node: Element) => node.closest(scope) === target.closest(scope) &&
        (!slide || node.closest('li') === slide);
    const hits = document.elementsFromPoint(x, y)
        .filter((node): node is HTMLImageElement | HTMLVideoElement =>
            (node instanceof HTMLVideoElement || node instanceof HTMLImageElement) &&
            samePost(node));
    // A transparent player layer may cover a poster and the actual video.
    const videos = hits.filter(node => node instanceof HTMLVideoElement);
    const candidates = videos.length ? videos : hits;
    if (!candidates.length) {
        // pointer-events:none removes some Instagram photos from the hit list.
        // Stay inside the clicked slide, post or link and require one visible photo.
        const region = target.closest('li,a[href],article,[role="dialog"],section,main');
        if (!region || region.closest(scope) !== target.closest(scope)) return;
        const pictures = [...region.querySelectorAll('img')].filter(img => {
            if (!samePost(img) || !img.checkVisibility?.({ checkOpacity: true })) return false;
            const r = img.getBoundingClientRect();
            return r.left <= x && r.right >= x && r.top <= y && r.bottom >= y;
        });
        if (pictures.length === 1) return pictures[0];
    }
    if (candidates.length !== 1) return;
    // Instagram can mount the photograph's click layer outside the list item.
    // The hit test must still find exactly one media element in the same post.
    return candidates[0];
}

type Point = { x: number; y: number };
type Selection = ReturnType<typeof identify>;

function onFeed() {
    return location.host === 'www.instagram.com' &&
        (location.pathname === '/' || /^\/[^/]+\/feed\/?$/.test(location.pathname));
}

// The toolbar already knows which post to download. Do not require a
// particular player tag, CSS class, overlay size, or number of video nodes.
function toolbarAt(target: Element, { x, y }: Point) {
    if (!onFeed() || target.closest('header,footer,nav,p,time,input,textarea,select,[contenteditable="true"],' +
        '[role="dialog"],[aria-modal="true"],[role="menu"],[role="menuitem"],[role="toolbar"],[role="textbox"],' +
        '[role="slider"],button[data-downloader],[data-downloader-notice]')) return;
    const button = target.closest('button');
    if (button && (button.clientWidth < 80 || button.clientHeight < 60)) return;
    let article = target.closest('article');
    if (!article) {
        if (target.matches('body,main,html')) return;
        const hits = document.elementsFromPoint(x, y);
        if (hits.some(node => node.matches('[role="dialog"],[aria-modal="true"]'))) return;
        const posts = hits.filter((node): node is HTMLElement => node.matches('article'));
        if (posts.length !== 1) return;
        article = posts[0];
    }
    const buttons = [...article.querySelectorAll<HTMLButtonElement>('button.download-btn[data-downloader="true"]')]
        .filter(b => b.closest('article') === article && !b.hasAttribute('data-video-cover-download'));
    if (buttons.length !== 1) return;
    const chosen = identify(buttons[0], article);
    if (chosen.code) return chosen;
}

function locate(target: Element, point: Point): Selection | undefined {
    try {
        const media = mediaAt(target, point.x, point.y);
        if (media) {
            const selection = identify(media);
            if (!onFeed() || selection.code || selection.avatar) return selection;
            return toolbarAt(target, point) || selection;
        }
        return toolbarAt(target, point);
    } catch { return; } // A carousel in transition is not a stable target.
}

// Match Firefox's exact frame ID in the top document, without accessing its
// contents. A hovered or focused player can change while the menu is opening.
function framePlayer(id: number) {
    const frame = [...document.querySelectorAll<HTMLIFrameElement>('article iframe')]
        .find(node => browser.runtime.getFrameId(node) === id);
    if (!frame) return;
    if (frame.closest('header,footer,nav,[role="dialog"],[role="menu"]')) return;
    const r = frame.getBoundingClientRect();
    if (r.width < 96 || r.height < 80) return;
    const x = (Math.max(r.left, 0) + Math.min(innerWidth, r.right)) / 2;
    const y = (Math.max(r.top, 0) + Math.min(innerHeight, r.bottom)) / 2;
    if (document.elementFromPoint(x, y) !== frame) return;
    const video = feedVideoAt(frame, x, y);
    if (!video) return;
    const box = video.getBoundingClientRect();
    const overlap = (Math.min(r.right, box.right) - Math.max(r.left, box.left)) *
        (Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top));
    if (overlap < 0.7 * Math.max(box.width * box.height, r.width * r.height)) return;
    const selection = identify(video);
    if (selection.code) return { frame, selection };
}

export function listenForMediaMenu(enabled: () => boolean) {
    if (typeof browser === 'undefined') return;
    type Hit = { target: Element; point: Point; opened: number; selection?: Selection };
    let hit: Hit | undefined;
    let pending: { id: number | null; selection?: Selection; frame?: HTMLIFrameElement } | undefined;
    let timer = 0;
    function reset() {
        hit = undefined;
        pending = undefined;
        clearTimeout(timer);
    }
    function remember(event: MouseEvent) {
        if (!event.isTrusted) return;
        reset();
        if (!enabled() || !(event.target instanceof Element)) return;
        const point = { x: event.clientX, y: event.clientY };
        hit = { target: event.target, point, opened: performance.now(), selection: locate(event.target, point) };
        timer = window.setTimeout(reset, onFeed() ? 60000 : 2000);
    }
    // A page can stop the contextmenu event without cancelling Firefox's menu.
    window.addEventListener('pointerdown', event => {
        if (event.button === 2 && onFeed()) remember(event);
    }, true);
    window.addEventListener('contextmenu', remember, true);
    window.addEventListener('pagehide', reset);

    function fromFirefox(id: number | null, atClick = false) {
        let actual: Element | null = null;
        try {
            if (id !== null) actual = browser.menus?.getTargetElement?.(id) || null;
        } catch { /* A trusted pointer snapshot can still identify the post. */ }
        const recent = hit && (atClick || performance.now() - hit.opened < 2000) ? hit : undefined;
        if (!actual && recent && onFeed()) return recent.selection || locate(recent.target, recent.point);
        if (recent?.selection && recent.target === actual) return recent.selection;
        if (recent) {
            const { x, y } = recent.point;
            const hits = document.elementsFromPoint(x, y);
            const top = hits[0];
            if (!top || (actual && !hits.includes(actual))) return;
            const control = recent.selection?.control;
            if (control && top.closest('[role="dialog"]') === control.closest('[role="dialog"]') &&
                (hits.includes(control) || feedVideoAt(top, x, y) === control)) return recent.selection;
            const current = locate(actual || top, recent.point);
            if (recent.selection && (current?.container !== recent.selection.container ||
                current.code !== recent.selection.code || current.index !== recent.selection.index)) return;
            return current;
        }
        // Firefox supplies the exact target even when a page handler consumed
        // both DOM events. Only use the actual element, never a previous click.
        if (!actual || !actual.isConnected || !onFeed()) return;
        const r = actual.getBoundingClientRect();
        if (!r.width || !r.height || actual.matches('body,main,article,html')) return;
        const point = { x: (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2,
            y: (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2 };
        if (!document.elementsFromPoint(point.x, point.y).includes(actual)) return;
        return locate(actual, point);
    }

    browser.runtime.onMessage.addListener((message, sender) => {
        if (sender.id !== browser.runtime.id || !enabled()) return;
        const feed = onFeed();
        const id = message?.targetId;
        if (!Number.isInteger(id) && !(feed && id === null)) return;
        if (feed && message.type === 'frame-probe' && Number.isInteger(id)) {
            reset();
            try {
                const player = framePlayer(id);
                if (!player) return;
                pending = { id, ...player };
                timer = window.setTimeout(reset, 60000);
                return Promise.resolve('video');
            } catch { return; }
        }
        if (message.type === (feed ? 'feed-probe' : 'probe-media')) {
            const selection = fromFirefox(id);
            reset();
            pending = { id, selection };
            timer = window.setTimeout(reset, 60000);
            return Promise.resolve(selection?.kind || (selection ? 'video' : false));
        }
        const frameClick = feed && (message.type === 'frame-media' || message.type === 'frame-zip');
        const zip = frameClick ? message.type === 'frame-zip' : message.type === (feed ? 'feed-zip' : 'save-zip');
        if (!frameClick && !zip && message.type !== (feed ? 'feed-media' : 'save-media')) return;
        // On the feed a command may arrive without a probe. Prefer the exact
        // saved selection, including its original post/slide identity checks.
        let selection: Selection | undefined;
        if (frameClick) {
            const frame = pending?.frame;
            if (pending && pending.id === id && frame?.isConnected && browser.runtime.getFrameId(frame) === id &&
                frame.closest('article') === pending.selection?.container) selection = pending.selection;
        } else if (!pending) {
            if (feed && hit) selection = fromFirefox(id, true);
        } else if (!pending.frame && pending.id === id) selection = pending.selection;
        reset();
        if (selection) {
            void runAction(selection.control, () => act(selection, zip, selection.kind || 'video'), zip);
        } else if (feed) {
            void runAction(document.createElement('button'), async () => {
                throw new MediaError('No post found here. Right-click inside the post or use its download icon.');
            });
        }
    });
}
