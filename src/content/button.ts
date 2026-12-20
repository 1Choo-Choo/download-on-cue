import { CLASS_CUSTOM_BUTTON } from '../constants';
import type { IconClassName, IconColor } from '../types/global';
import { checkType, downloadResource } from './utils/fn';
import { storageCache } from './utils/storage';

// Use the toolbar's wave and arrow silhouette at the existing 20px button size.
const svgDownloadBtn = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" focusable="false">
    <path d="M10 2h4a1 1 0 0 1 1 1v6h3.1a.85.85 0 0 1 .62 1.43l-6 6.3a1 1 0 0 1-1.44 0l-6-6.3A.85.85 0 0 1 5.9 9H9V3a1 1 0 0 1 1-1Z"/>
    <path d="M2 15.5c3.7 0 5.7 5.25 10 5.25s6.3-5.25 10-5.25" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
</svg>`;

const svgZipBtn = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" focusable="false">
    <rect x="3" y="2" width="18" height="20" rx="4" stroke="currentColor" stroke-width="2.25"/>
    <path fill="currentColor" d="M9 3h3v2H9zm3 2h3v2h-3zM9 7h3v2H9zm3 2h3v2h-3z"/>
    <path fill="currentColor" fill-rule="evenodd" d="M10.7 12h2.6c.92 0 1.68.65 1.84 1.55l.58 3.2A1.9 1.9 0 0 1 13.85 19h-3.7a1.9 1.9 0 0 1-1.87-2.25l.58-3.2A1.87 1.87 0 0 1 10.7 12ZM10.6 15.25v1.8h2.8v-1.8z"/>
</svg>`;

const svgNewtabBtn = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="140 -820 680 680" width="20" height="20" fill="currentColor">
	<path d="M212.31-140Q182-140 161-161q-21-21-21-51.31v-535.38Q140-778 161-799q21-21 51.31-21h222.3q12.77 0 21.39 8.62 8.61 8.61 8.61 21.38T456-768.62q-8.62 8.62-21.39 8.62h-222.3q-4.62 0-8.46 3.85-3.85 3.84-3.85 8.46v535.38q0 4.62 3.85 8.46 3.84 3.85 8.46 3.85h535.38q4.62 0 8.46-3.85 3.85-3.84 3.85-8.46v-222.3q0-12.77 8.62-21.39 8.61-8.61 21.38-8.61t21.38 8.61q8.62 8.62 8.62 21.39v222.3Q820-182 799-161q-21 21-51.31 21H212.31ZM760-717.85 409.85-367.69q-8.31 8.3-20.89 8.5-12.57.19-21.27-8.5-8.69-8.7-8.69-21.08 0-12.38 8.69-21.08L717.85-760H590q-12.77 0-21.38-8.62Q560-777.23 560-790t8.62-21.38Q577.23-820 590-820h193.84q15.47 0 25.81 10.35Q820-799.31 820-783.84V-590q0 12.77-8.62 21.38Q802.77-560 790-560t-21.38-8.62Q760-577.23 760-590v-127.85Z" />
</svg>`;

// Parse the three bundled SVG constants once. No page markup is used.
const icons = new Map<string, Element>();
function icon(svg: string) {
    if (!icons.has(svg)) {
        const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
        icons.set(svg, document.importNode(doc.documentElement, true));
    }
    return icons.get(svg)!.cloneNode(true);
}

function iconButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.downloader = 'true';
    button.onfocus = () => {
        if (button.matches(':focus-visible')) {
            button.style.outline = '2px solid #168aff';
            button.style.outlineOffset = '2px';
            button.style.boxShadow = '0 0 0 2px white';
        }
    };
    button.onblur = () => {
        button.style.removeProperty('outline');
        button.style.removeProperty('outline-offset');
        button.style.removeProperty('box-shadow');
    };
    return button;
}

function createCustomBtn(svg: string, iconColor: IconColor, className: IconClassName) {
    const newBtn = iconButton();
    newBtn.appendChild(icon(svg));
    newBtn.className = CLASS_CUSTOM_BUTTON + ' ' + className;
    newBtn.setAttribute('style', `appearance:none;border:0;background:transparent;margin:0;cursor:pointer;padding:8px;z-index: 0;display:inline-flex;color:${iconColor}`);
    newBtn.onmouseenter = () => {
        newBtn.style.setProperty('filter', 'drop-shadow(0px 0px 10px deepskyblue)');
    };
    newBtn.onmouseleave = () => {
        newBtn.style.removeProperty('filter');
    };
    switch (className) {
        case 'newtab-btn':
            newBtn.setAttribute('title', 'Open In New Tab');
            break;
        case "download-btn":
            newBtn.setAttribute('title', 'Download');
            break;
        case "zip-btn":
            newBtn.setAttribute('title', 'Download ZIP');
            break;
    }
    newBtn.setAttribute('aria-label', newBtn.title);
    newBtn.firstElementChild?.setAttribute('aria-hidden', 'true');
    return newBtn;
}

export function addCustomBtn(node: any, iconColor: IconColor, position: 'before' | 'after' = 'after', supportsZip = false) {
    if (!(node instanceof HTMLElement)) return;
    const { setting_show_open_in_new_tab_icon, setting_show_zip_download_icon } = storageCache.settings;
    const downloadBtn = createCustomBtn(svgDownloadBtn, iconColor, 'download-btn');
    let newtabBtn, zipBtn;
    if (!(checkType() !== 'pc' && window.location.pathname.startsWith('/stories/'))) {
        if (setting_show_open_in_new_tab_icon) {
            newtabBtn = createCustomBtn(svgNewtabBtn, iconColor, 'newtab-btn');
        }
    }
    if (
        checkType() === 'pc' &&
        setting_show_zip_download_icon &&
        window.location.host === 'www.instagram.com' &&
        supportsZip
    ) {
        zipBtn = createCustomBtn(svgZipBtn, iconColor, 'zip-btn');
    }
    if (position === 'before') {
        if (newtabBtn) {
            node.insertBefore(newtabBtn, node.firstChild);
        }
        node.insertBefore(downloadBtn, node.firstChild);
        if (zipBtn) {
            node.insertBefore(zipBtn, node.firstChild);
        }
    } else {
        if (newtabBtn) {
            node.appendChild(newtabBtn);
        }
        node.appendChild(downloadBtn);
        if (zipBtn) {
            node.appendChild(zipBtn);
        }
    }
}

export function addVideoDownloadCoverBtn(node: HTMLDivElement) {
    const newBtn = iconButton();
    newBtn.appendChild(icon(svgDownloadBtn));
    newBtn.className = CLASS_CUSTOM_BUTTON;
    newBtn.setAttribute('style', 'appearance:none;border:0;background:transparent;margin:0;padding:0;cursor: pointer;position:absolute;left:4px;top:4px;color:white');
    newBtn.setAttribute('title', 'Download Video Cover');
    newBtn.setAttribute('aria-label', newBtn.title);
    newBtn.firstElementChild?.setAttribute('aria-hidden', 'true');
    newBtn.dataset.videoCoverDownload = "true";
    newBtn.onmouseenter = () => {
        newBtn.style.setProperty('scale', '1.1');
    };
    newBtn.onmouseleave = () => {
        newBtn.style.removeProperty('scale');
    };
    node.appendChild(newBtn);
}

export function handleVideoCoverDownloadBtn(node: HTMLElement) {
    if (window.location.pathname.split('/')[2] === 'reels' && !node.querySelector('img')) {
        const bgEl = node.querySelector('[style*="background-image"]');
        if (bgEl) {
            const url = window
                .getComputedStyle(bgEl)
                .getPropertyValue('background-image')
                .match(/url\((.*)\)/)?.[1];
            if (url) {
                return downloadResource({
                    url: JSON.parse(url),
                });
            }
        }
    } else {
        const imgSrc = node.querySelector('img')?.getAttribute('src');
        if (imgSrc) {
            return downloadResource({
                url: imgSrc,
            });
        }
    }
    throw new Error('Cover unavailable');
}
