import { storageCache, getMediaCache } from '../utils/storage';
import dayjs from 'dayjs';
import { getImgOrVideoUrl, smallerVersion } from '../utils/media';
import { downloadResource, openInNewTab } from '../utils/fn';
import { getMediaName } from '../utils/filename';
import { MediaType } from "../../constants";

function findFeedDataEdges(obj: Record<string, any>): Array<Record<string, any>> | null {
    if (obj) {
        if (Array.isArray(obj.edges)) {
            return obj.edges;
        }
        if (Array.isArray(obj.relatedPosts?.threads)) {
            return obj.relatedPosts.threads;
        }
    }

    for (const key in obj) {
        if (typeof obj[key] === 'object') {
            const result = findFeedDataEdges(obj[key]);
            if (result) {
                return result;
            }
        } else if (Array.isArray(obj[key])) {
            for (const item of obj[key]) {
                const result = findFeedDataEdges(item);
                if (result) {
                    return result;
                }
            }
        }
    }

    return null;
}

async function handleMedia(post: any, action: 'download' | 'open') {
    const urls = new Map<string, ReturnType<typeof smallerVersion>>();
    const gif = post.giphy_media_info?.first_party_cdn_proxied_images?.fixed_height?.webp;
    if (gif) urls.set(gif, undefined);
    const media = post.carousel_media?.length || getImgOrVideoUrl(post) ? post : post.text_post_app_info?.linked_inline_media;
    for (const item of media?.carousel_media?.length ? media.carousel_media : [media]) {
        const url = getImgOrVideoUrl(item);
        if (url) urls.set(url, smallerVersion(item));
    }
    if (!urls.size) throw new Error('Threads media unavailable');
    let reduced = false;
    for (const [url, alternate] of urls) {
        if (!storageCache.settings.setting_enable_threads) throw new Error('Threads disabled');
        if (action === 'open') await openInNewTab(url);
        else {
            const smaller = await downloadResource({
                url, alternate, username: post.user?.username, datetime: dayjs.unix(post.taken_at),
                id: getMediaName(url), type: MediaType.Threads
            });
            reduced ||= smaller;
        }
    }
    return reduced;
}

export function threadCode(path: string) {
    return path.match(/^\/@?[\w.]+\/post\/([\w-]+)\/?$/)?.[1];
}

export function threadIn(container: HTMLElement) {
    for (const link of container.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (link.origin !== location.origin || link.closest('[data-pressable-container="true"]') !== container) continue;
        const code = threadCode(link.pathname);
        if (code) return code;
    }
}

export async function handleThreadsPost(container: HTMLDivElement, action: 'download' | 'open') {
    const code = threadIn(container);
    const post = code && await loadThread(code);
    if (!post) throw new Error('Threads post unavailable');
    return handleMedia(post, action);
}

export async function loadThread(postCode: string) {
    const { threads } = await getMediaCache(['threads'], postCode);
    const data = new Map(threads || []);
    const thread = data.get(postCode) as Record<string, any> | undefined;

    if (thread) {
        return thread.post || thread;
    } else {
        for (const script of window.document.scripts) {
            try {
                const innerHTML = script.innerHTML;

                if (innerHTML.includes('thread_items')) {
                    const arr = findFeedDataEdges(JSON.parse(innerHTML));

                    if (Array.isArray(arr)) {
                        const data = arr
                            .map(
                                (i) =>
                                    i.node?.text_post_app_thread?.thread_items ||
                                    i.node?.thread_items ||
                                    i.node?.thread?.thread_items ||
                                    i.text_post_app_thread?.thread_items ||
                                    i.thread_items
                            )
                            .flat()
                            .find((i: Record<string, any> | undefined) => i?.post?.code === postCode);

                        if (data) {
                            const { post } = data;
                            return post;
                        }
                    }
                }
            } catch {
            }
        }
    }
    return undefined;
}
