import { runPost } from './selection';
import { CLASS_CUSTOM_BUTTON } from "../constants";
import type { IconColor } from '../types/global';
import { handleVideoMaskClip } from "./utils/video";
import { addCustomBtn } from './button';
import type { PageHandler } from './handlers';
import { storageCache } from "./utils/storage";

export class ReelPageHandler implements PageHandler {
    match(url: URL) {
        return url.pathname.startsWith('/reel/');
    }

    process(iconColor: IconColor) {

        const dialogNode = document.querySelector('div[role="dialog"]:has(video)');
        const node = dialogNode || document;
        const commentBtn = node.querySelector('path[d="M20.656 17.008a9.993 9.993 0 1 0-3.59 3.615L22 22Z"]');
        this.handleVideo(dialogNode);
        if (commentBtn && node.getElementsByClassName(CLASS_CUSTOM_BUTTON).length === 0) {
            addCustomBtn(commentBtn.parentNode?.parentNode?.parentNode?.parentNode?.parentNode, iconColor, 'before', true);
        } else if (!node.getElementsByClassName(CLASS_CUSTOM_BUTTON).length) {
            addCustomBtn(node.querySelector('main section:has(svg), article section:has(svg)'), iconColor, 'after', true);
        }
    }

    async onCustomButtonClick(target: HTMLButtonElement) {
        const container = target.closest<HTMLElement>('article,[role="dialog"],main') || target.parentElement!.parentElement!;
        return runPost(target, container);
    }

    private handleVideo(dialogNode: Element | null) {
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
