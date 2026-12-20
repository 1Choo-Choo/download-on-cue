import { carouselItems, fetchDownload, smallerVersion, fileUrl, getDataFromAPI, getImgOrVideoUrl, MediaError, ownerName, pageOwner } from './media';
export { getDataFromAPI, getImgOrVideoUrl } from './media';
import { MESSAGE_OPEN_URL } from '../../constants';
import { DownloadParams, formatFilename } from './filename';

import { storageCache } from './storage';

export async function openInNewTab(url: string) {
    if (!fileUrl(url)) {
        throw new MediaError('The original file is unavailable. Refresh the page and try again.');
    }
    try {
        await chrome.runtime.sendMessage({ type: MESSAGE_OPEN_URL, data: url });
    } catch {
        window.open(url, '_blank', 'noopener,noreferrer');
    }
}

export async function forceDownload(blob: string, filename: string, extension: string) {
    const { setting_format_replace_jpeg_with_jpg } = storageCache.settings;
    if (setting_format_replace_jpeg_with_jpg) {
        extension = extension.replace('jpeg', 'jpg');
    }
    const a = document.createElement('a');
    a.href = blob;
    a.download = `${filename}.${extension}`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(blob);
    }, extension === 'zip' ? 10000 : 30000);
}

export const getUrlFromInfoApi = async (articleNode: HTMLElement, mediaIdx = 0): Promise<Record<string, any> | null> => {
    const data = await getDataFromAPI(articleNode, mediaIdx);
    if (!data) return null;

    const slides = carouselItems(data);
    const item = slides ? slides[mediaIdx] : data;
    if (!getImgOrVideoUrl(item)) {
        throw new MediaError('This slide is unavailable. Select it again and retry.');
    }
    return {
        url: getImgOrVideoUrl(item),
        alternate: smallerVersion(item),
        taken_at: data.taken_at ?? item.taken_at,
        owner: ownerName(data) || ownerName(item) || pageOwner(articleNode),
        slideId: slides ? item.id || item.pk : undefined,
        isCarousel: !!slides,
    };
};

// Share the entire action, including the save, across repeated clicks.
const actions = new Map<string, Promise<boolean>>();
export function saveOnce(key: string, run: () => Promise<boolean>, fallback: string) {
    const active = actions.get(key);
    if (active) return active;
    const task = Promise.resolve().then(run).then(reduced => {
        setTimeout(() => actions.delete(key), 650);
        return reduced;
    }, error => {
        actions.delete(key);
        throw error instanceof MediaError ? error : new MediaError(fallback);
    });
    actions.set(key, task);
    return task;
}

export function downloadResource(params: DownloadParams, expected?: 'video' | 'image') {
    return saveOnce('file/' + params.url, async () => {
        const filename = formatFilename(params);
        const alternate = storageCache.settings.setting_quality_fallback === true ? params.alternate : undefined;
        const { file, reduced } = await fetchDownload(params.url, alternate);
        if (expected && !file.type.startsWith(expected + '/')) {
            throw new MediaError('The site returned a different file type. Try opening the post directly.');
        }
        await forceDownload(URL.createObjectURL(file), filename, file.type.split('/')[1]);
        return reduced;
    }, 'The file could not be downloaded. Please retry or reload the post.');
}

export const checkType = () => {
    if (navigator && navigator.userAgent && /Mobi|Android|iPhone/i.test(navigator.userAgent)) {
        if (navigator && navigator.userAgent && /(iPhone|iPad|iPod|iOS)/i.test(navigator.userAgent)) {
            return 'ios';
        } else {
            return 'android';
        }
    } else {
        return 'pc';
    }
};
