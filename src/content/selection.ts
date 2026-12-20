import dayjs from 'dayjs';
import { downloadResource, openInNewTab } from './utils/fn';
import { type DownloadParams, getMediaName } from './utils/filename';
import { MediaError, RetryableError, carouselItems, fileUrl, findPostCode, getDataFromAPI, getImgOrVideoUrl,
    ownerName, pageOwner, postCode, smallerVersion } from './utils/media';
import { getCurrentStepFromDotsList } from './utils/dom';
import { MediaType } from '../constants';
import { getMediaCache, storageCache } from './utils/storage';
import { type Control, isRetry } from './utils/status';
import { loadThread, threadCode, threadIn } from './threads/post';
import { StoriesPageHandler } from './stories';

function slidePosition(slide: HTMLElement) {
    const transform = getComputedStyle(slide).transform;
    if (transform === 'none' || !slide.clientWidth) return null;
    return Math.round(Math.abs(new DOMMatrix(transform).m41) / slide.clientWidth);
}

function currentSlide(container: HTMLElement, code: string) {
    const slides = [...container.querySelectorAll<HTMLElement>('li')].filter(li => li.querySelector('img,video'));
    const current = container.querySelectorAll('button[aria-current="step"], button[aria-current="true"]');
    const active = new Set<number>();
    for (const button of current) {
        const dots = button.parentElement?.querySelectorAll(':scope > button');
        if (dots && dots.length > 1) active.add([...dots].indexOf(button));
    }
    // Instagram may keep only neighbouring slides mounted. Use the absolute
    // translation of the visible slide instead of its position in that subset.
    const visible = slides.filter(slide => {
        const box = slide.getBoundingClientRect();
        if (!box.width || !box.height || box.bottom <= 0 || box.top >= innerHeight) return false;
        const x = box.left + box.width / 2, y = (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2;
        return document.elementsFromPoint(x, y).includes(slide);
    });
    if (visible.length === 1) {
        const pos = Number(visible[0].getAttribute('aria-posinset'));
        const absolute = pos > 0 ? pos - 1 : slidePosition(visible[0]);
        if (absolute !== null) active.add(absolute);
    }
    if (active.size > 1) throw new MediaError('Wait for the carousel to settle and try again.');
    if (active.size) return [...active][0];
    const selectors = [
        'article>div>div:nth-child(1)>div>div:nth-child(2)>div',
        'article>div>div:nth-child(2)>div>div:nth-child(2)>div',
        'div[role=button]>div>div>div>div>div>div:nth-child(2)>div',
        ':scope>div>div:nth-child(1)>div>div>div:nth-child(2)>div',
        ':scope>div>div:nth-child(2)>div>div>div>div>div>div>div:nth-child(2)>div',
    ];
    for (const selector of selectors) {
        const dots = container.querySelectorAll(selector);
        if (dots.length < 2) continue;
        const index = getCurrentStepFromDotsList(dots);
        if (index >= 0) return index;
    }
    const query = new URLSearchParams(location.search).get('img_index');
    if (postCode(location.pathname) === code && query !== null) {
        if (!/^\d+$/.test(query) || !Number.isSafeInteger(Number(query)) || Number(query) < 1) {
            throw new MediaError('Invalid slide number. Select the slide again.');
        }
        return Number(query) - 1;
    }
    return -1;
}

function visibleSlide(container: HTMLElement) {
    const visible = [...container.querySelectorAll('li')].filter(li => {
        if (!li.querySelector('video,img')) return false;
        const r = li.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).includes(li);
    });
    return visible.length === 1 ? visible[0] : null;
}

function visibleFile(container: HTMLElement, index: number) {
    const slides = [...container.querySelectorAll<HTMLElement>('li')].filter(li => li.querySelector('img,video'));
    const positioned = slides.some(li => slidePosition(li) !== null);
    const node = positioned ? slides.find(li => slidePosition(li) === index) :
        slides.length ? slides[index] : index > 0 ? null : container;
    const video = node?.querySelector('video');
    if (video) return video.currentSrc || video.src;
    const images = [...node?.querySelectorAll('img') || []].filter(i => !i.closest('header') && i.clientWidth >= 120);
    const image = images.sort((a,b) => b.clientWidth*b.clientHeight - a.clientWidth*a.clientHeight)[0];
    return image?.currentSrc || image?.src;
}


type Media = HTMLImageElement | HTMLVideoElement;
type Kind = 'video' | 'image';
const unavailable = 'Could not identify this media. Open its post directly and try again.';
const changed = 'The media changed. Select it again.';
const kindOf = (item: any): Kind => item?.video_versions?.length || item?.media_type === 2 ? 'video' : 'image';

function activePlayer(player: Media, container: HTMLElement) {
    const row = player.closest('li')?.parentElement;
    if (row && row.contains(container.querySelector('li video,li img'))) return true;
    if (!/^\/reels?\//.test(location.pathname)) return true;
    const players = container.querySelectorAll('video');
    if (players.length === 1) return players[0] === player;
    const visible = [...players].filter(video => {
        const r = video.getBoundingClientRect();
        const height = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
        const width = Math.min(innerWidth, r.right) - Math.max(0, r.left);
        return height > Math.min(innerHeight, r.height) * 0.6 && width > r.width * 0.6;
    });
    return visible.length === 1 && visible[0] === player;
}

export function identify(control: Control, scope?: HTMLElement) {
    const media = control instanceof HTMLButtonElement ? undefined : control;
    const threads = location.host === 'www.threads.com';
    const story = location.pathname.startsWith('/stories/');
    const article = control.closest<HTMLElement>(threads ? '[data-pressable-container="true"]' : 'article');
    const container = scope || (story ? control.closest('section') : article ||
        control.closest<HTMLElement>('[role="dialog"],main')) || document.body;
    const link = media?.closest<HTMLAnchorElement>('a[href]');
    const path = link?.origin === location.origin ? link.pathname : '';
    const linked = threads ? threadCode(path) : postCode(path);
    const avatar = media instanceof HTMLImageElement && !linked && !story &&
        (!!media.closest('header') || (!!link && /^\/@?[\w.]+\/?$/.test(path)));
    let code: string | undefined;
    if (!avatar && !story) {
        if (threads) code = linked || threadIn(container);
        else if (linked) code = linked;
        else if (article || !media || (postCode(location.pathname) && activePlayer(media, container))) {
            code = findPostCode(container);
        }
    }
    // A toolbar click may have no active dot or URL index. Only infer a
    // list offset when the complete album is mounted and one slide is visible.
    const li = media ? media.closest('li') : visibleSlide(container);
    const row = li?.parentElement ? [...li.parentElement.children].filter(el => el.querySelector('img,video')) : [];
    const position = Number(li?.getAttribute('aria-posinset'));
    const index = position > 0 ? position - 1 : !threads && !story && !avatar && code ?
        currentSlide(container, code) : -1;
    const storyButton = story ? container.querySelector<HTMLButtonElement>('button.download-btn[data-downloader]') : null;
    const steps = storyButton?.parentElement?.firstElementChild?.querySelectorAll(':scope>div');
    const step = steps ? [...steps].findIndex(node => node.childNodes.length === 1) : -1;
    const type = threads ? MediaType.Threads : story ? (location.pathname.startsWith('/stories/highlights/')
        ? MediaType.Highlight : MediaType.Story) : /\/reels?\//.test(path || location.pathname) ? MediaType.Reel : MediaType.Post;
    const kind: Kind | undefined = media ? (media instanceof HTMLVideoElement ? 'video' : 'image') : undefined;
    const src = media ? media.currentSrc || media.src : '';
    return { control, container, code, type, storyButton, step, kind, threads, avatar, index,
        mounted: row.length, offset: li ? row.indexOf(li) : -1, href: location.href,
        src, declaredSrc: media?.src, poster: media instanceof HTMLVideoElement ? media.poster : '',
        visible: !media && !story ? visibleFile(container, index) : undefined };
}

type Selection = ReturnType<typeof identify>;
function check(s: Selection) {
    const now = identify(s.control, s.control instanceof HTMLButtonElement ? s.container : undefined);
    if (!s.control.isConnected || !s.container.contains(s.control) ||
        (s.threads && !storageCache.settings.setting_enable_threads) ||
        Object.keys(now).some(key => now[key as keyof Selection] !== s[key as keyof Selection])) throw new MediaError(changed);
}

export function selectMedia(data: any, s: Pick<Selection,'src'|'index'|'mounted'|'offset'|'kind'>) {
    const slides = carouselItems(data);
    let item = data;
    if (slides) {
        const candidates = slides.filter(it => getImgOrVideoUrl(it) && kindOf(it) === s.kind);
        const exact = s.src ? candidates.filter(it => {
            const list = s.kind === 'video' ? it.video_versions : it.image_versions2?.candidates;
            return list?.some((entry: {url: string}) => entry.url === s.src);
        }) : [];
        const position = (s.kind || s.index < 0) && s.mounted === slides.length && s.offset >= 0 ? s.offset : s.index;
        item = exact.length === 1 ? exact[0] : position >= 0 ? slides[position] :
            candidates.length === 1 && !(data.carousel_media_count > slides.length) &&
            slides.every(it => getImgOrVideoUrl(it)) ? candidates[0] : undefined;
    }
    if (!item || (s.kind && kindOf(item) !== s.kind) || !getImgOrVideoUrl(item)) {
        throw new MediaError(slides ? 'This slide is unavailable. Select it again and retry.' : unavailable);
    }
    return { item, number: slides ? slides.indexOf(item) + 1 : undefined };
}

async function lookup(s: Selection, archive: boolean) {
    if (!s.code) return;
    if (s.threads) {
        const post = await loadThread(s.code);
        const inline = post?.text_post_app_info?.linked_inline_media;
        return inline && !getImgOrVideoUrl(post) && !carouselItems(post) ? { ...post, ...inline } : post;
    }
    const refresh = isRetry(s.control);
    if (!archive && !refresh && (s.kind === 'video' || s.type === MediaType.Reel)) {
        const cache = await getMediaCache(['reels_edges_data','profile_reels_edges_data'], s.code);
        for (const rows of Object.values(cache)) {
            const item = new Map<string, any>(rows || []).get(s.code);
            if (item?.video_versions?.length && getImgOrVideoUrl(item)) return item;
        }
    }
    return getDataFromAPI(s.container, archive ? undefined : s.index, s.code, refresh);
}

function single(params: DownloadParams, kind: Kind) {
    const versions = [{ url: params.url }];
    return { alternate: params.alternate, pk: params.id || getMediaName(params.url), user: { username: params.username },
        taken_at: params.datetime ? dayjs(params.datetime).unix() : undefined,
        ...kind === 'video' ? { media_type: 2, video_versions: versions } :
            { media_type: 1, image_versions2: { candidates: versions } } };
}

async function load(s: Selection, archive: boolean) {
    check(s);
    const data = await lookup(s, archive);
    check(s);
    if (data) return data;
    const url = s.src || s.visible;
    if (!fileUrl(url) || (archive && s.code)) {
        if (s.code) throw new RetryableError('No downloadable media found. Open the post directly or retry.');
        throw new MediaError('No downloadable media found. Open the post directly or refresh it and try again.');
    }
    const user = s.avatar ? s.control.closest('a')?.pathname.split('/')[1] || location.pathname.split('/')[1] : undefined;
    const kind = s.kind || (s.container.querySelector('video') ? 'video' : 'image');
    return single({ url, id: user, username: user }, kind);
}

export async function act(s: Selection, archive: boolean, expected = s.kind) {
    check(s);
    const zip = async (loader: () => Promise<any>) => {
        const { handleZipDownload } = await import('./utils/zip');
        return handleZipDownload(s.container, s.control, { key: s.code || s.src || s.href, type: s.type, load: loader });
    };
    if (s.storyButton && s.kind && s.container.querySelectorAll(s.kind === 'video' ? 'video' : 'img[decoding="sync"]').length === 1) {
        const kind = s.kind;
        return new StoriesPageHandler().onCustomButtonClick(s.storyButton, async params => {
            check(s);
            if (!archive) return downloadResource(params, kind);
            return zip(async () => { check(s); return single(params, kind); });
        });
    }
    if (archive) return zip(() => load(s, true));
    const data = await load(s, false);
    const { item, number } = selectMedia(data, { ...s, kind: expected });
    const url = getImgOrVideoUrl(item);
    if (s.control.classList.contains('newtab-btn')) return openInNewTab(url);
    const time = data.taken_at || item.taken_at;
    return downloadResource({
        url, alternate: item.alternate || smallerVersion(item), type: s.type, index: number,
        username: ownerName(data) || ownerName(item) || pageOwner(s.container),
        id: (number && (item.pk || item.id)) || (s.avatar && item.pk) || getMediaName(url),
        datetime: time ? dayjs.unix(time) : s.container.querySelector('time')?.getAttribute('datetime'),
    }, expected || kindOf(item));
}

export function runPost(target: HTMLButtonElement, container: HTMLElement) {
    return act(identify(target, container), target.classList.contains('zip-btn'));
}
