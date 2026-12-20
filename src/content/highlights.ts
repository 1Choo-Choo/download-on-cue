import { getMediaCache } from './utils/storage';
import { getImgOrVideoUrl, smallerVersion, MediaError } from './utils/media';
import dayjs from 'dayjs';
import { checkType, downloadResource, openInNewTab } from './utils/fn';
import { DownloadParams, getMediaName } from './utils/filename';
import type { Highlight } from '../types/highlights';
import type { ReelsMedia } from '../types/global';
import { MediaType } from "../constants";
import { storageCache } from './utils/storage';
import { getParentSectionNode } from "./utils/dom";

function findHighlight(obj: Record<string, any>): Highlight.XdtApiV1FeedReelsMediaConnection | undefined {
    for (const key in obj) {
        if (key === 'xdt_api__v1__feed__reels_media__connection') {
            return obj[key];
        } else if (typeof obj[key] === 'object' && obj[key] !== null) {
            const result = findHighlight(obj[key]);
            if (result) {
                return result;
            }
        }
    }
}

export async function highlightsOnClicked(target: HTMLButtonElement, containerNode: Element | null, save = downloadResource) {
    const sectionNode = getParentSectionNode(target) || containerNode;
    if (!sectionNode) {
        throw new MediaError('Open the Highlight and try again.');
    }
    const pathname = window.location.pathname; // "/stories/highlights/18023929792378379/"
    const pathnameArr = pathname.split('/');
    const { setting_format_use_indexing } = storageCache.settings;

    const final = (url: string, filenameObj?: Omit<DownloadParams, 'url' | 'type'>) => {
        if (target.className.includes('download-btn')) {
            if (filenameObj) {
                return save({
                    url: url,
                    ...filenameObj,
                    type: MediaType.Highlight,
                });
            } else {
                let posterName = 'highlights';
                for (const item of sectionNode.querySelectorAll('a[role=link]')) {
                    const hrefArr = item
                        .getAttribute('href')
                        ?.split('/')
                        .filter((_) => _);
                    if (hrefArr?.length === 1) {
                        posterName = hrefArr[0];
                        break;
                    }
                }
                const postTime = [...sectionNode.querySelectorAll('time')].find((i) => i.classList.length !== 0)
                    ?.getAttribute('datetime');
                return save({
                    url: url,
                    username: posterName,
                    datetime: postTime,
                    id: getMediaName(url),
                    type: MediaType.Highlight,
                });
            }
        } else {
            return openInNewTab(url);
        }
    };

    let mediaIndex = 0;

    const handleMedias = (data: Highlight.Node) => {
        const media = data.items[mediaIndex];
        const url = getImgOrVideoUrl(media);
        if (!url) return false;
        return final(url, {
            alternate: smallerVersion(media),
            username: data.user.username,
            datetime: dayjs.unix(media.taken_at),
            id: data.id,
            index: setting_format_use_indexing ? mediaIndex + 1 : undefined
        });
    };

    target.parentElement?.firstElementChild?.querySelectorAll(':scope>div').forEach((i, idx) => {
        if (i.childNodes.length === 1) {
            mediaIndex = idx;
        }
    });

    const { reels_media, highlights_data } = await getMediaCache(['reels_media', 'highlights_data']);

    //  profile page highlight on Android
    if (checkType() === 'android') {
        const itemOnAndroid = (reels_media || []).find((i: ReelsMedia.ReelsMedum) => i.id === 'highlight:' + pathnameArr[3]);
        if (itemOnAndroid) {
            const task = handleMedias(itemOnAndroid);
            if (task) return task;
        }
        for (const item of sectionNode.querySelectorAll<HTMLImageElement>('img')) {
            if (item.srcset !== '') {
                return final(item.src);
            }
        }
    }

    const localData = new Map(highlights_data || []).get('highlight:' + pathnameArr[3]) as Highlight.Node | undefined;
    const cached = localData && handleMedias(localData);
    if (cached) return cached;

    for (const script of window.document.scripts) {
        try {
            const innerHTML = script.innerHTML;
            const data = JSON.parse(innerHTML);
            if (innerHTML.includes('xdt_api__v1__feed__reels_media__connection')) {
                const res = findHighlight(data);
                const edge = res?.edges.find(e => e.node.id === 'highlight:' + pathnameArr[3]);
                const task = edge && handleMedias(edge.node);
                if (task) return task;
            }
        } catch {
        }
    }

    const videoUrl = sectionNode.querySelector('video')?.getAttribute('src');
    if (videoUrl) {
        return final(videoUrl);
    }

    for (const item of sectionNode.querySelectorAll<HTMLImageElement>('img[referrerpolicy="origin-when-cross-origin"]')) {
        if (item.classList.length > 1) {
            return final(item.src);
        }
    }

    throw new MediaError('This Highlight is unavailable. Reopen it and try again.');
}
