import { pageStyles } from './utils/styles';
import type { PageHandler } from "./handlers";
import { CLASS_CUSTOM_BUTTON, likeIconSelector, tagIconSelector } from "../constants";
import type { IconColor } from "../types/global";
import { addCustomBtn } from "./button";
import { postOnClicked } from "./post";
import { storageCache } from "./utils/storage";
import { handleVideoMaskClip } from "./utils/video";

export class FeedPageHandler implements PageHandler {
    match(url: URL, pathnameList: string[]) {
        const isFeedPage = pathnameList.length === 2 && pathnameList[1] === 'feed';
        return url.pathname === '/' || isFeedPage;
    }

    process(iconColor: IconColor, changed?: Set<HTMLElement>) {
        const articles = changed || document.querySelectorAll('article');
        for (const article of articles) {
            if (!article.isConnected) continue;
            this.handleVideo(article);
            const tagNode = article.querySelector(tagIconSelector);
            if (tagNode) {
                article.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
                    const emptyNode = img.parentElement?.nextElementSibling;
                    if (emptyNode instanceof HTMLDivElement && emptyNode.childNodes.length === 0) {
                        pageStyles.set(emptyNode, 'pointer-events', 'none');
                    }
                });
            } else {
                article.querySelectorAll<HTMLImageElement>(':scope img').forEach((img) => {
                    pageStyles.set(img, 'z-index', '999');
                });
            }
            if (article.getElementsByClassName(CLASS_CUSTOM_BUTTON).length) continue;
            const like = article.querySelector(likeIconSelector);
            // Prefer the action row itself when Instagram adds another wrapper.
            const row = like?.closest('section,[role="toolbar"]') ||
                article.querySelector('[role="toolbar"]:has(button,[role="button"])');
            const legacy = like?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement;
            const anchor = row && article.contains(row) && !row.querySelector('video') ? row : legacy;
            if (anchor && article.contains(anchor)) addCustomBtn(anchor, iconColor, 'after', true);
        }
    }

    async onCustomButtonClick(target: HTMLButtonElement) {
        return postOnClicked(target);
    }

    private handleVideo(article: HTMLElement) {
        const { setting_enable_video_controls } = storageCache.settings;
        if (!setting_enable_video_controls) return;

        const videos = article.querySelectorAll('video');
        for (let i = 0; i < videos.length; i++) {
            const videoPlayerMaskDiv = videos[i].closest('[data-visualcompletion="ignore-late-mutation"]')?.querySelector('div[role="group"]');
            if (videoPlayerMaskDiv instanceof HTMLDivElement) {
                handleVideoMaskClip(videoPlayerMaskDiv, videos[i], { keepPlayingOnTap: true })
            }
        }
    }
}
