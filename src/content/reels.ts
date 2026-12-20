import { runPost } from './selection';
import { checkType } from './utils/fn';
import { CLASS_CUSTOM_BUTTON } from "../constants";
import type { IconColor } from '../types/global';
import { findVideoPlayerMask, handleVideoMaskClip } from "./utils/video";
import { addCustomBtn } from './button';
import type { PageHandler } from './handlers';
import { likeIconSelector } from '../constants';
import { storageCache } from './utils/storage';

export class ReelsPageHandler implements PageHandler {
    match(url: URL) {
        return url.pathname.startsWith('/reels/');
    }

    process(iconColor: IconColor) {
        this.handleVideo()
        const reelsList =
            checkType() === 'pc'
                ? document.querySelectorAll('section>main>div>div')
                : document.querySelectorAll('section>main>div>div>div');
        // The reels viewer opened from the feed is rendered outside `section main`.
        // Find each of its reels from the video, up to the item that also holds the like button.
        const viewerItems: Element[] = [];
        for (const video of document.querySelectorAll('video')) {
            if (video.closest('section main')) continue;
            let node = video.parentElement;
            for (let depth = 0; node && node !== document.body && depth < 20; depth++, node = node.parentElement) {
                if (node.querySelector(likeIconSelector)) {
                    viewerItems.push(node);
                    break;
                }
            }
        }
        for (const item of [...reelsList, ...viewerItems]) {
            const likeBtn = item.querySelector(likeIconSelector);
            if (likeBtn && item.getElementsByClassName(CLASS_CUSTOM_BUTTON).length === 0) {
                addCustomBtn(
                    likeBtn.parentNode?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode,
                    checkType() === 'pc' ? iconColor : 'white',
                    'before'
                );
            }
        }
    }

    async onCustomButtonClick(target: HTMLButtonElement) {
        const container = target.closest<HTMLElement>('article,[role="dialog"],main') || target.parentElement!.parentElement!;
        return runPost(target, container);
    }

    private handleVideo() {
        if (!storageCache.settings.setting_enable_video_controls) {
            return
        }

        const handled = new Set<HTMLVideoElement>();
        const points = document.querySelector('svg polyline[points="20.643 3.357 12 12 3.353 20.647"]')
        if (points) {
            const listDiv = points.closest('div[tabindex="-1"]')?.children[1]
            if (listDiv) {
                for (const wrapperDiv of listDiv.children) {
                    const videoTarget = wrapperDiv.querySelector('video');
                    if (videoTarget instanceof HTMLVideoElement) {
                        const videoPlayerDiv = wrapperDiv.querySelector('div[role="group"]')
                        if (videoPlayerDiv instanceof HTMLDivElement) {
                            handleVideoMaskClip(videoPlayerDiv, videoTarget, { bottomDiv: videoPlayerDiv.firstElementChild?.firstElementChild });
                            handled.add(videoTarget);
                        }
                    }
                }
            }
        } else {
            const mainDiv = document.querySelector("main")
            if (mainDiv?.firstElementChild) {
                for (const videoContainer of mainDiv.firstElementChild.children) {
                    const videoPlayerDiv = videoContainer.querySelector('div[role="group"]')
                    const videoTarget = videoContainer.querySelector('video');
                    if (videoPlayerDiv instanceof HTMLDivElement && videoTarget) {
                        handleVideoMaskClip(videoPlayerDiv, videoTarget, { bottomDiv: videoPlayerDiv.firstElementChild?.firstElementChild })
                        handled.add(videoTarget);
                    }
                }
            }
        }

        // The reels feed nests players differently depending on how it was opened, so
        // pair up whatever the layout-specific passes above could not reach. This runs
        // on every pass: the bottom inset depends on where the player currently sits.
        for (const videoTarget of document.querySelectorAll('video')) {
            if (handled.has(videoTarget)) continue;
            const videoPlayerDiv = findVideoPlayerMask(videoTarget);
            if (videoPlayerDiv) {
                handleVideoMaskClip(videoPlayerDiv, videoTarget, { bottomDiv: videoPlayerDiv.firstElementChild?.firstElementChild });
            }
        }
    }
}
