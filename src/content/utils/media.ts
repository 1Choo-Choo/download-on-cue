// Instagram shortcodes encode the numeric media ID in a URL-safe alphabet.
// Keep the arithmetic exact beyond Number.MAX_SAFE_INTEGER.
export function mediaId(code: string): string | null {
    if (!/^[A-Za-z0-9_-]{1,12}$/.test(code)) return null;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let id = 0n;
    for (const c of code) id = id * 64n + BigInt(alphabet.indexOf(c));
    return id ? String(id) : null;
}

export function postCode(path: string) {
    return path.match(/^\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)\/?$/)?.[1];
}

export function findPostCode(article: HTMLElement) {
    const direct = postCode(location.pathname);
    const isArticle = article.matches('article');
    const scope = article.closest('[role="dialog"],main') || document;
    const primary = !isArticle || scope.querySelector('article') === article;
    // An article owns its timestamp. A suggested article must never inherit
    // the route of a different post that happens to be open in the same tab.
    const codes = new Set<string>();
    const timestamp = article.querySelector('time')?.closest('a[href]');
    for (const link of article.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (link.origin !== location.origin || link.closest('article') !== (isArticle ? article : null)) continue;
        const code = postCode(link.pathname);
        if (!code) continue;
        if (link === timestamp && (isArticle || !direct)) return code;
        codes.add(code);
    }
    if (primary && direct) return direct;
    if (codes.size === 1) return [...codes][0];
}

export function ownerName(data: any): string | undefined {
    return data?.owner?.username || data?.user?.username;
}

export function pageOwner(article: HTMLElement) {
    const name = location.pathname.match(/^\/([\w.]+)\/(?:p|reel|tv)\//)?.[1];
    if (name) return name;
    for (const link of article.querySelectorAll('header a[href], h2 a[href], h3 a[href]')) {
        const username = link.getAttribute('href')?.match(/^\/([\w.]+)\/?$/)?.[1];
        if (username) return username;
    }
}

// A rejected CDN link must not win again over refreshed metadata.
const expired = new Map<string, number>();
function rememberExpired(url: string) {
    if (expired.size >= 128) expired.delete(expired.keys().next().value!);
    expired.set(url, Date.now() + 15 * 60000);
}

export class MediaError extends Error {}

function isHttps(value: unknown): value is string {
    return typeof value === 'string' && /^https:\/\//i.test(value);
}

export function fileUrl(value: unknown): value is string {
    return isHttps(value) && (expired.get(value) ?? 0) <= Date.now();
}

function rankedCandidates(item: any) {
    const video = item?.media_type === 2 || item?.video_versions?.length > 0;
    const candidates = video ? item?.video_versions : item?.image_versions2?.candidates;
    const ranked: { url: string; area: number }[] = [];
    if (Array.isArray(candidates)) {
        for (const candidate of candidates) {
            if (!isHttps(candidate?.url)) continue;
            const area = Number(candidate.width) * Number(candidate.height);
            ranked.push({ url: candidate.url, area: Number.isFinite(area) && area > 0 ? area : 0 });
        }
    }
    return ranked.sort((a, b) => b.area - a.area);
}

export function getImgOrVideoUrl(item: any): string {
    const best = rankedCandidates(item)[0]?.url;
    return fileUrl(best) ? best : '';
}

// Keep candidate selection inside the same slide and the same media type.
export function smallerVersion(item: any) {
    const [best, ...rest] = rankedCandidates(item);
    if (!best?.area) return;
    const alt = rest.find(candidate => candidate.area && candidate.area < best.area &&
        candidate.url !== best.url && fileUrl(candidate.url));
    if (!alt) return;
    return { url: alt.url, kind: item?.media_type === 2 || item?.video_versions?.length ? 'video' : 'image' };
}

export class RetryableError extends MediaError {}
class MissingVersion extends RetryableError {}

export async function fetchDownload(url: string, alternate?: ReturnType<typeof smallerVersion>, cancel?: AbortSignal) {
    try {
        return { file: await fetchMedia(url, cancel), reduced: false };
    } catch (error) {
        if (!(error instanceof MissingVersion) || !alternate || cancel?.aborted) throw error;
        const file = await fetchMedia(alternate.url, cancel);
        if (!file.type.startsWith(alternate.kind + '/')) throw new MediaError('The alternate file has an unexpected format.');
        return { file, reduced: true };
    }
}

// A Reel's embedded data can include carousel_media: null even when the
// feed omits the field entirely. Only actual slides indicate a carousel.
export function carouselItems(item: any): any[] | null {
    const slides = item?.carousel_media;
    return Array.isArray(slides) && slides.length > 0 ? slides : null;
}

function usable(item: any) {
    const slides = carouselItems(item);
    if (slides) return slides.some(s => !!getImgOrVideoUrl(s));
    return item?.media_type !== 8 && !(item?.carousel_media_count > 0) && !!getImgOrVideoUrl(item);
}

export function missingSlide(item: any): number | null {
    const slides = carouselItems(item);
    if (!slides) return item?.media_type === 8 || item?.carousel_media_count > 0 ? 1 : null;
    const index = slides.findIndex(s => !getImgOrVideoUrl(s));
    if (index >= 0) return index + 1;
    return item.carousel_media_count > slides.length ? slides.length + 1 : null;
}

function checkAccess(status: number) {
    if (status === 429) throw new MediaError('Too many requests. Wait before trying again.');
    if (status === 401) throw new MediaError('Sign in and reopen this post to download it.');
    if (status === 403) throw new MediaError('Access denied. Check that you can view this post.');
}

export function createLookup() {
    const cache = new Map<string, { expires: number, item: any }>();
    const pending = new Map<string, Promise<any>>();
    async function request(id: string, appId?: string) {
        const response = await fetch(location.origin + '/api/v1/media/' + id + '/info/', {
            credentials: 'same-origin',
            headers: appId ? { 'X-IG-App-ID': appId } : {},
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
            signal: AbortSignal.timeout(15000),
        });
        checkAccess(response.status);
        if (!response.ok) return null;
        const body = await response.json();
        const item = body?.items?.[0];
        if (body?.message === 'login_required') checkAccess(401);
        if (body?.status !== 'ok' || !Array.isArray(body.items) || !usable(item)) return null;
        if (typeof item.pk === 'string' && item.pk !== id) return null;
        if (item.code && mediaId(item.code) !== id) return null;
        if (missingSlide(item)) return item;
        if (cache.size >= 64) cache.delete(cache.keys().next().value!);
        cache.set(id, { expires: Date.now() + 60000, item });
        return item;
    }
    return {
        async get(id: string, appId?: string, refresh = false) {
            if (refresh) cache.delete(id);
            if (!/^\d+$/.test(id)) return null;
            const hit = cache.get(id);
            if (hit && hit.expires > Date.now() && usable(hit.item) && !missingSlide(hit.item)) return hit.item;
            cache.delete(id);
            if (!pending.has(id)) {
                pending.set(id, request(id, appId).catch(error => {
                    if (error instanceof MediaError) throw error;
                    return null;
                }).finally(() => pending.delete(id)));
            }
            return pending.get(id);
        }
    };
}

const lookup = createLookup();
export async function getDataFromAPI(article: HTMLElement, slide?: number, selectedCode?: string, refresh = false) {
    const storyId = location.pathname.match(/^\/stories\/(?!highlights\/)[^/]+\/(\d+)/)?.[1];
    const code = storyId ? undefined : selectedCode ?? findPostCode(article);
    const id = storyId || (code && mediaId(code));
    if (!id) return null;
    let appId: string | undefined;
    for (const script of document.scripts) {
        appId = script.text.match(/"(?:X-IG-App-ID|APP_ID)"\s*:\s*"?(\d+)/i)?.[1];
        if (appId) break;
    }
    let partial;
    // A direct page may already have its own media. Never use unrelated recommendations.
    if (!refresh && code && postCode(location.pathname) === code) {
        for (const script of document.scripts) {
            const raw = script.text;
            if (!raw.includes(code) || !(raw.includes('image_versions2') || raw.includes('video_versions'))) continue;
            try {
                const stack = [JSON.parse(raw)];
                while (stack.length) {
                    const node = stack.pop();
                    if (!node || typeof node !== 'object') continue;
                    if (node.code === code && usable(node)) {
                        const slides = carouselItems(node);
                        if (!slides || !missingSlide(node)) return node;
                        if (slide !== undefined && getImgOrVideoUrl(slides[slide])) return node;
                        partial = node;
                    }
                    for (const child of Object.values(node)) {
                        if (child && typeof child === 'object') stack.push(child);
                    }
                }
            } catch { /* non-JSON script */ }
        }
    }
    const item = await lookup.get(id, appId, refresh);
    return item && (!code || !item.code || code === item.code) ? item : partial ?? null;
}

export async function fetchMedia(url: string, cancel?: AbortSignal) {
    if (!fileUrl(url)) throw new Error('Missing media file');
    const timeout = AbortSignal.timeout(180000);
    const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
    let response: Response;
    try {
        response = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
    } catch (error) {
        if (cancel?.aborted) throw error;
        throw new RetryableError('Could not reach the media server. Check your connection.');
    }
    if ([403, 404, 410].includes(response.status)) {
        rememberExpired(url);
        if (response.status !== 403) throw new MissingVersion('This link expired. Click again to request a fresh link.');
        throw new MediaError('This link expired or access was denied. Click again to request a fresh link.');
    }
    checkAccess(response.status);
    if ([500, 502, 503, 504].includes(response.status)) throw new MissingVersion('The media server is unavailable. Try again later.');
    if (response.status !== 200 && response.status !== 206) throw new Error('Media unavailable');
    const file = await response.blob().catch(error => {
        if (cancel?.aborted) throw error;
        throw new RetryableError('The download was interrupted.');
    });
    if (!file.size || !/^(image|video)\/[a-z0-9.+-]+$/i.test(file.type)) {
        throw new Error('Unexpected media format');
    }
    const range = response.headers.get('Content-Range');
    const length = response.headers.get('Content-Length');
    if (response.status === 206 || range !== null) {
        const match = range?.match(/^bytes 0-(\d+)\/(\d+)$/i);
        if (!match || Number(match[1]) !== file.size - 1 || Number(match[2]) !== file.size) {
            throw new RetryableError('The server returned only part of the file. Please try again.');
        }
    }
    if (length !== null && !response.headers.has('Content-Encoding') && Number(length) !== file.size) {
        throw new RetryableError('The file size was incomplete. Please try again.');
    }
    return file;
}
