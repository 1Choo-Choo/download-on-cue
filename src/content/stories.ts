import { pageStyles } from './utils/styles';
import { getMediaCache } from './utils/storage';
import { getImgOrVideoUrl, smallerVersion } from './utils/media';
import dayjs from 'dayjs';
import { checkType, downloadResource, getUrlFromInfoApi, openInNewTab } from './utils/fn';
import { getMediaName } from './utils/filename';
import type { Stories } from '../types/stories';
import type { ReelsMedia } from '../types/global';
import { getParentSectionNode } from "./utils/dom";
import { CLASS_CUSTOM_BUTTON, MediaType, shareIconSelector } from "../constants";
import { storageCache } from './utils/storage';
import { handleStoriesVideoVolumeChange, handleVideoMaskClip } from "./utils/video";
import { addCustomBtn } from './button';
import type { PageHandler } from './handlers';
import { highlightsOnClicked } from './highlights';

async function storyGetUrl(target: HTMLElement, sectionNode: any) {
    const res = /\/\d+\/?$/.test(location.pathname) ? await getUrlFromInfoApi(target) : null;
    let url = res?.url;
    if (!url) {
        if (sectionNode.querySelector('video > source')) {
            url = sectionNode.querySelector('video > source').getAttribute('src');
        } else if (sectionNode.querySelector('img[decoding="sync"]')) {
            const img = sectionNode.querySelector('img[decoding="sync"]');
            url = img.srcset.split(/ \d+w/g)[0].trim(); // extract first src from srcset attr. of img
            if (url && url.length > 0) {
                return { url };
            }
            url = sectionNode.querySelector('img[decoding="sync"]').getAttribute('src');
        } else if (sectionNode.querySelector('video')) {
            url = sectionNode.querySelector('video').getAttribute('src');
        }
    }
    return { url, alternate: res?.alternate };
}

// 递归搜索包含 rootView 的对象
function findRootView(obj: Record<string, any>): Record<string, any> | undefined {
    for (const key in obj) {
        if (key === 'rootView') {
            return obj[key];
        } else if (typeof obj[key] === 'object' && obj[key] !== null) {
            const result = findRootView(obj[key]);
            if (result) {
                return result;
            }
        }
    }
}

function findStories(obj: Record<string, any>): Stories.XdtApiV1FeedReelsMedia | undefined {
    for (const key in obj) {
        if (key === 'xdt_api__v1__feed__reels_media') {
            return obj[key];
        } else if (typeof obj[key] === 'object' && obj[key] !== null) {
            const result = findStories(obj[key]);
            if (result) {
                return result;
            }
        }
    }
}

export class StoriesPageHandler implements PageHandler {
    private containerNode: Element | null = null

    match(url: URL) {
        return url.pathname.startsWith('/stories/');
    }

    process() {
        const node = document.querySelector('section')?.querySelector('img[decoding="sync"]')?.nextSibling;
        if (node instanceof HTMLDivElement && !node.childElementCount) {
            pageStyles.set(node, 'pointer-events', 'none');
        }
        let wrapperDiv = document.querySelector('body>div:not([hidden])>div>div>div:not([hidden])>div:not([hidden])>div>div section')
        if (checkType() == "android") {
            wrapperDiv = document.querySelector('body>div:not([hidden])>div>div>div:not([hidden])>div:not([hidden])>div>div>div>div')
        }
        if (!wrapperDiv) wrapperDiv = document.querySelector('section:has(svg circle):has(video,img)');
        if (!wrapperDiv) return;
        this.containerNode = wrapperDiv
        const storyMenuBtn = wrapperDiv.querySelector('svg circle');
        if (storyMenuBtn && wrapperDiv?.getElementsByClassName(CLASS_CUSTOM_BUTTON).length === 0) {
            addCustomBtn(storyMenuBtn.parentNode?.parentNode?.parentNode?.parentNode?.parentNode, 'white');
        }
        this.handleVideo(wrapperDiv)
    }

    async onCustomButtonClick(target: HTMLButtonElement, save = downloadResource) {
        if (location.pathname.startsWith('/stories/highlights/')) {
            return highlightsOnClicked(target, this.containerNode, save);
        }
        const pathname = window.location.pathname;
        const pathnameArr = pathname.split('/').filter((e) => e);
        const posterName = pathnameArr[1];
        const { setting_format_use_indexing } = storageCache.settings;

        const handleMedia = (item: Stories.ReelsMedum, mediaIndex: number) => {
            const media = item.items[mediaIndex];
            if (!media) return false;
            if (dayjs.unix(media.expiring_at).isBefore(dayjs())) {
                return false;
            }
            const url = getImgOrVideoUrl(media);
            if (!url) return false;
            const final = (obj: any) => {
                if (target.className.includes('download-btn')) {
                    return save({ ...obj, type: MediaType.Story });
                } else {
                    return openInNewTab(obj.url);
                }
            };
            return final({
                alternate: smallerVersion(media),
                url: url,
                username: item.user.username,
                datetime: dayjs.unix(media.taken_at),
                id: item.id,
                index: setting_format_use_indexing ? mediaIndex + 1 : undefined,
            });
        };

        const { stories_reels_media, stories_user_ids, reels_media } = await getMediaCache([
            'stories_reels_media',
            'stories_user_ids',
            'reels_media'
        ]);

        const stories_reels_media_data: Map<string, Stories.ReelsMedum> = new Map(stories_reels_media || []);

        // no media_id in url
        if (pathnameArr.length === 2) {
            let mediaIndex = 0;
            const steps = target.parentElement!.firstElementChild!.querySelectorAll(':scope>div');
            // multiple media, find the media index
            if (steps.length > 1) {
                steps.forEach((item, index) => {
                    if (item.childNodes.length === 1) {
                        mediaIndex = index;
                    }
                });
            }

            const user_id = new Map(stories_user_ids || []).get(posterName);
            if (typeof user_id === 'string') {
                const item = stories_reels_media_data.get(user_id);
                if (item && item.user?.username === posterName && steps.length === item.items.length) {
                    const result = handleMedia(item, mediaIndex);
                    if (result) return result;
                }
            }

            // When the story page is loaded directly (or reloaded), the stories data is embedded
            // in the HTML instead of arriving via XHR, so it never reaches the cache. Read it from
            // the page, but only use the entry that belongs to the user in the URL, since after
            // in-app navigation the embedded data can be for a different user.
            for (const script of window.document.scripts) {
                try {
                    const innerHTML = script.innerHTML;
                    if (!innerHTML.includes('xdt_api__v1__feed__reels_media')) continue;
                    const res = findStories(JSON.parse(innerHTML));
                    const item = res?.reels_media.find(
                        (i) => i.user?.username === posterName || (typeof user_id === 'string' && i.id === user_id)
                    );
                    const task = item && handleMedia(item, mediaIndex);
                    if (task) return task;
                } catch {
                }
            }

            for (const script of window.document.scripts) {
                try {
                    const innerHTML = script.innerHTML;
                    const data = JSON.parse(innerHTML);
                    if (innerHTML.includes('rootView')) {
                        const rootViewData = findRootView(data);
                        const id = rootViewData?.props.media_owner_id || rootViewData?.props.id;
                        const item = stories_reels_media_data.get(id);
                        const task = item?.user?.username === posterName && handleMedia(item, mediaIndex);
                        if (task) return task;
                    }
                } catch {
                }
            }
        } else {
            const mediaId = pathnameArr.at(-1)!;

            for (const item of [...stories_reels_media_data.values()]) {
                for (let i = 0; i < item.items.length; i++) {
                    if (item.items[i].pk === mediaId) {
                        const result = handleMedia(item, i);
                        if (result) return result;
                    }
                }
            }

            for (const script of window.document.scripts) {
                try {
                    const innerHTML = script.innerHTML;
                    const data = JSON.parse(innerHTML);
                    if (innerHTML.includes('xdt_api__v1__feed__reels_media')) {
                        const res = findStories(data);
                        for (const reel of res?.reels_media || []) {
                            const index = reel.items.findIndex(i => String(i.pk) === mediaId);
                            const task = index >= 0 && handleMedia(reel, index);
                            if (task) return task;
                        }
                    }
                } catch {
                }
            }

            const item = (reels_media || []).find((i: ReelsMedia.ReelsMedum) => i.media_ids?.includes(mediaId));
            const task = item && handleMedia(item, item.media_ids.indexOf(mediaId));
            if (task) return task;
        }
        const sectionNode = getParentSectionNode(target) || this.containerNode;
        if (sectionNode) {
            const { url, alternate } = await storyGetUrl(target, sectionNode);
            if (url) {
                const postTime = sectionNode.querySelector('time')?.getAttribute('datetime');
                if (target.className.includes('download-btn')) {
                    return save({
                        url, alternate,
                        username: posterName,
                        datetime: dayjs(postTime),
                        id: getMediaName(url),
                        type: MediaType.Story,
                    });
                } else {
                    return openInNewTab(url);
                }
            }
        }
        throw new Error('Story unavailable');
    }

    private handleVideo(wrapperDiv: Element) {
        if (!storageCache.settings.setting_enable_video_controls) {
            return
        }

        const videos = wrapperDiv.querySelectorAll('video');
        for (let i = 0; i < videos.length; i++) {
            const videoPlayerMaskDiv = videos[i].closest("section")?.querySelector('div[role="group"]')
            if (videoPlayerMaskDiv instanceof HTMLDivElement && !videoPlayerMaskDiv.querySelector('input,textarea,[contenteditable="true"]')) {
                handleVideoMaskClip(videoPlayerMaskDiv, videos[i], {
                    onVolumeChange: handleStoriesVideoVolumeChange,
                    bottomDiv: wrapperDiv.querySelector(shareIconSelector)?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode,
                })
            }
        }
    }
}
