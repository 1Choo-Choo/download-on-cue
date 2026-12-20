import { registerPlayerData } from './player-response';
import { registerBili } from './bili-response';
import { responseBytes } from '../../stream/labels';
import { webUrl, isPlaylist, manifestRoute } from '../../shared/web-video';

export type Kind = 'yt-file' | 'hls' | 'dash' | 'sabr' | 'mp4' | 'webm' | 'ogv';
export interface Seen { url: string; kind: Kind; bytes?:number; time: number; page: string; }
const records = new Map<string, Seen[]>();
const key = (tab: number, frame: number) => tab + '/' + frame;
function clean(raw:string) {
    const url=new URL(raw);
    if (/(^|\.)youtube\.com$/.test(url.hostname) && url.pathname==='/watch' && url.searchParams.get('v')) {
        return url.origin+'/watch?v='+url.searchParams.get('v');
    }
    return raw.split('#')[0];
}

export function mediaKind(url: URL, method: string, mime: string): Kind | undefined {
    const type = mime.toLowerCase().split(';')[0].trim();
    if (method === 'POST' && type === 'application/vnd.yt-ump' && url.hostname.endsWith('.googlevideo.com') &&
        url.protocol === 'https:' && url.pathname === '/videoplayback' && url.searchParams.has('sabr')) return 'sabr';
    if (method !== 'GET' || /^(text\/html|application\/json)/.test(type)) return;
    if (/^(application|audio)\/(x-|vnd\.apple\.)?mpegurl$/.test(type)) return 'hls';
    if (type === 'application/dash+xml') return 'dash';
    if (isPlaylist(url)) return /\.mpd$/i.test(url.pathname) ? 'dash' : 'hls';
    if (!type || /^(?:(?:application|binary)\/octet-stream|application\/xml|text\/(?:plain|xml))$/.test(type)) {
        const kind=manifestRoute(url);
        if(kind)return kind;
    }
    if (url.hostname.endsWith('.googlevideo.com')) {
        // A successful complete-file address can be matched to an advertised
        // track. Never reinterpret an individual segment or UMP as a file.
        if (url.protocol==='https:' && url.pathname==='/videoplayback' &&
            /^(audio|video)\/(mp4|webm)$/.test(type) &&
            ['itag','id','clen'].every(k=>url.searchParams.get(k)) &&
            ['range','sq','sabr','ump','bytestart','byteend'].every(k=>!url.searchParams.has(k))) return 'yt-file';
        return;
    }
    if (/\.(m4s|cmfv|cmfa|ts|m4a|aac)$/i.test(url.pathname) ||
        /(?:^|[/_.-])(?:part|seg(?:ment)?|init|chunk|frag(?:ment)?)[\d_.-]/i.test(url.pathname) ||
        ['range','bytestart','byteend','sq'].some(k => url.searchParams.has(k))) return;
    return type === 'video/mp4' ? 'mp4' : type === 'video/webm' ? 'webm' : type === 'video/ogg' ? 'ogv' : undefined;
}
export function detected(tab: number, frame: number, page: string) {
    const now = Date.now();
    return (records.get(key(tab,frame)) || []).filter(r => r.page === clean(page) && now - r.time < 3600000);
}
function clear(tab: number) {
    for (const k of records.keys()) if (k.startsWith(tab + '/')) records.delete(k);
}
export function observeMedia() {
    registerBili();
    registerPlayerData();
    browser.tabs.onRemoved.addListener(clear);
    browser.tabs.onUpdated.addListener((id, change) => {
        if (change.status === 'loading') clear(id);
    });
    browser.webRequest.onResponseStarted.addListener(d => {
        if (d.incognito || d.tabId < 0 || d.frameId < 0 || ![200,206].includes(d.statusCode) || !d.documentUrl) return;
        const page = webUrl(d.documentUrl);
        const url = webUrl(d.url);
        if (!page || !url || [page.hostname,url.hostname].some(h => h === 'www.instagram.com' || h === 'www.threads.com')) return;
        const mime = d.responseHeaders?.find(h => h.name.toLowerCase() === 'content-type')?.value || '';
        const kind = mediaKind(url,d.method,mime);
        if (!kind || ((kind === 'sabr' || kind === 'yt-file') && !/(^|\.)youtube(?:-nocookie)?\.com$/.test(page.hostname))) return;
        const k = key(d.tabId,d.frameId);
        if (kind==='yt-file' || kind==='sabr') {
            // The event page can be unloaded while a long video is playing.
            // Only the same isolated player frame may retain this observation.
            void browser.tabs.sendMessage(d.tabId,{
                type:'player-media',kind,url:url.href,origin:page.origin
            },{ frameId:d.frameId }).catch(()=>{});
        }
        if(kind==='hls' || kind==='dash') {
            const found=detected(d.tabId,d.frameId,page.href).some(r=>r.url===url.href);
            if(!found)void browser.tabs.sendMessage(d.tabId,{
                type:'frame-playlist',kind,url:url.href,page:page.href
            },{ frameId:d.frameId }).catch(()=>{});
        }
        const list = detected(d.tabId,d.frameId,page.href).filter(r => r.url !== url.href &&
            !(kind === 'sabr' && r.kind === kind && new URL(r.url).searchParams.get('id') === url.searchParams.get('id')));
        const header=(name:string)=>d.responseHeaders?.find(h=>h.name.toLowerCase()===name)?.value;
        const bytes=responseBytes(d.statusCode,header);
        list.unshift({ url:url.href, kind, bytes, time:Date.now(), page:clean(page.href) });
        records.delete(k);
        records.set(k,list.slice(0,16));
        if (records.size > 80) records.delete(records.keys().next().value!);
    }, { urls:['https://*/*','http://*/*'],types:['media','xmlhttprequest','other'] }, ['responseHeaders']);
}
