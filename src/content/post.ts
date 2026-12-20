import { pageStyles } from './utils/styles';
import { postCode } from './utils/media';
import { CLASS_CUSTOM_BUTTON, likeIconSelector, tagIconSelector } from '../constants';
import { storageCache } from './utils/storage';
import type { IconColor } from '../types/global';
import { handleVideoMaskClip } from "./utils/video";
import { addCustomBtn } from './button';
import type { PageHandler } from './handlers';
import { postDetailOnClicked } from './post-detail';

export async function postOnClicked(target: HTMLButtonElement) {
    const direct = postCode(location.pathname);
    const article = target.closest<HTMLElement>('article');
    const container = article || (direct && (target.closest<HTMLElement>('[role="dialog"], main') ||
        document.querySelector<HTMLElement>('main')));
    if (!container) throw new Error('Post container unavailable');
    return postDetailOnClicked(target, container);
}

export class PostPageHandler implements PageHandler {
    match(url: URL, pathnameList: string[]) {
        const isPostDetailWithNameInUrl = pathnameList.length === 3 && pathnameList[1] === 'p'; // https://www.instagram.com/frankinjection/p/CwAb4TEoRE_/?img_index=1
        const isReelDetailWithNameInUrl = pathnameList.length === 3 && pathnameList[1] === 'reel'; // https://www.instagram.com/philsnelgrove/reel/B5GeRJoBAc1/
        return url.pathname.startsWith('/p/') || isPostDetailWithNameInUrl || isReelDetailWithNameInUrl || url.pathname.startsWith('/tv/');
    }

    process(iconColor: IconColor) {
        const dialogNode = document.querySelector<HTMLDivElement>('div[role="dialog"]:has(article,video,section img)');
        const wrapperNode = dialogNode ?? document.querySelector('main');
        const tagNode = document.querySelector(tagIconSelector);

        this.handleVideo(dialogNode);
        if (tagNode) {
            if (wrapperNode) {
                wrapperNode.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
                    const emptyNode = img.parentElement?.nextElementSibling;
                    if (emptyNode instanceof HTMLDivElement && emptyNode.childNodes.length === 0) {
                        pageStyles.set(emptyNode, 'pointer-events', 'none');
                    }
                });
            }
        } else if (dialogNode) {
            dialogNode.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
                pageStyles.set(img, 'z-index', '999');
            });
        } else {
            document
                .querySelector('main > div > div')
                ?.querySelectorAll<HTMLImageElement>('img')
                .forEach((img) => (pageStyles.set(img, 'z-index', '999')));
        }

        const likeBtn = wrapperNode?.querySelector(likeIconSelector);
        const btnsContainer =
            dialogNode?.querySelector('article section, section:has(svg)') ||
            (!dialogNode && document.querySelector('main[role="main"] section')) ||
            likeBtn?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode?.parentNode;
        if (btnsContainer instanceof HTMLElement && btnsContainer.getElementsByClassName(CLASS_CUSTOM_BUTTON).length === 0) {
            addCustomBtn(window.getComputedStyle(btnsContainer).display == "grid" ? btnsContainer.firstElementChild : btnsContainer, iconColor, 'after', true);
        }
    }

    async onCustomButtonClick(target: HTMLButtonElement) {
        return postOnClicked(target);
    }

    private handleVideo(dialogNode: HTMLDivElement | null) {
        const { setting_enable_video_controls } = storageCache.settings;
        if (!setting_enable_video_controls) return;

        const videos = (dialogNode || document).querySelectorAll('video');
        for (let i = 0; i < videos.length; i++) {
            const videoPlayerMaskDiv = videos[i].closest('[tabindex="-1"]')?.querySelector('div[role="group"]');
            if (videoPlayerMaskDiv instanceof HTMLDivElement) {
                handleVideoMaskClip(videoPlayerMaskDiv, videos[i], { keepPlayingOnTap: true })
            }
        }
    }
}
