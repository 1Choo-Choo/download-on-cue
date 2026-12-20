import { biliAddress } from '../../shared/player-data';
import { webUrl, mediaUrl } from '../../shared/web-video';
import { phPlaylist } from '../../shared/ph-media';

const site = /^https:\/\/(?:[\w-]+\.)*pornhub\.(?:com|org)$/i;
type Request = { origin: string; count: number };
const pending = new Map<string, Request>();

// Preserve the originating site's ordinary cross-origin context, without
// the watch URL, query string or cookies. Never change another tab's traffic.
export function playlistHeaders(d: browser.webRequest._OnBeforeSendHeadersDetails) {
    if (d.incognito || d.tabId !== -1 || !d.requestHeaders || !pending.has(d.url)) return;
    if(d.method!=='GET')return;
    const background = browser.runtime.getURL('_generated_background_page.html');
    if (d.originUrl !== background && d.documentUrl !== background) return;
    const { origin } = pending.get(d.url)!;
    const requestHeaders = d.requestHeaders.filter(h => !/^(origin|referer)$/i.test(h.name));
    requestHeaders.push({ name:'Origin', value:origin }, { name:'Referer', value:origin+'/' });
    return { requestHeaders };
}

export function registerPlaylistHeaders() {
    browser.webRequest.onBeforeSendHeaders.addListener(playlistHeaders,
        { urls:['https://*.phncdn.com/hls/*','https://*.phncdn.com/*/hls/*','https://*.bilivideo.com/*','https://*.bilivideo.cn/*',
            'https://*.bstarstatic.com/*','https://*.bilibili.com/*','https://*.bilibili.tv/*','https://*.akamaized.net/*'], types:['xmlhttprequest'] }, ['blocking','requestHeaders']);
}

// Register only the exact outgoing file while its request is being issued.
// The capability is job-local. No communication with a tab is necessary.
export async function fetchPlaylistPart(url:string, root:string, origin:string | undefined, signal:AbortSignal, range?:string) {
    if(!mediaUrl(root) || !mediaUrl(url,root))throw new Error('Unsupported media transport.');
    const options:RequestInit={ credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', mode:'cors', signal };
    if (range)options.headers={ Range:range };
    if (!origin || !site.test(origin) || !phPlaylist(root) || !phPlaylist(url) ||
        webUrl(url)?.href!==url || !webUrl(root)) return fetch(url,options);
    return fetchInContext(url,origin,options);
}

// Retain the initiating frame's site origin only on a selected, complete
// Bilibili track. Do not propagate cookies, the full watch URL or redirects.
export function fetchTrack(url:string,origin:string|undefined,options:RequestInit) {
    if(!mediaUrl(url))return Promise.reject(new Error('Unsupported media transport.'));
    if(!origin || !/^https:\/\/(?:[\w-]+\.)*(?:bilibili\.(?:com|tv)|biliintl\.com)$/.test(origin) ||
        !biliAddress(url) || options.credentials!=='omit' || options.redirect!=='error')return fetch(url,options);
    return fetchInContext(url,origin,options);
}

async function fetchInContext(url:string,origin:string,options:RequestInit) {
    const entry=pending.get(url) || { origin,count:0 };
    if (entry.origin!==origin) throw new Error('Conflicting media origins.');
    entry.count++;
    pending.set(url,entry);
    try { return await fetch(url,options); }
    finally { if (!--entry.count) pending.delete(url); }
}
