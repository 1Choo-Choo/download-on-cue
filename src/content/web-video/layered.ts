import { isPlaylist, manifestRoute, webUrl } from '../../shared/web-video';

export type FrameList = {url:string;kind:'hls'|'dash'};
export const layeredPlayers='.videojs-player,.videojs-player-container,.video-js,.vds-player,media-player,media-controller,[data-media-player],.jwplayer,.plyr';

export function listedResource(raw:string):FrameList|undefined {
    const u=webUrl(raw);
    if(!u || u.protocol!=='https:' || !u.hostname.includes('.') || u.port ||
        /(?:^|\.)(?:instagram\.com|threads\.com|localhost|local|internal|home\.arpa)$|^\d+\.\d+\.\d+\.\d+$/i.test(u.hostname) ||
        /(?:^|[/_.-])(?:adverts?|ads?|preroll|promos?|trailer|preview|audio|subtitles?)[/_.-]/i.test(u.pathname) ||
        ['range','sq','bytestart','byteend'].some(k=>u.searchParams.has(k)))return;
    const kind=isPlaylist(u)?(/\.mpd$/i.test(u.pathname)?'dash':'hls'):manifestRoute(u);
    if(kind)return { url:u.href,kind };
}

// A canvas has no currentSrc. Never pick the first or last playlist on a
// page with competing episodes. A single master can have several children.
export function uniquePlaylist(entries:FrameList[]) {
    const lists=new Map<string,FrameList>();
    for(const entry of entries) {
        const list=listedResource(entry.url);
        if(list && list.kind===entry.kind)lists.set(list.url,list);
    }
    const items=[...lists.values()];
    if(items.length<2)return items[0];
    const masters=items.filter(l=>l.kind==='hls' &&
        /(?:^|[/_.-])(?:master|multivariant)(?:[_.-][^/]*)?$/i.test(new URL(l.url).pathname));
    if(!masters.length) {
        // Some packagers keep the original container in the basename,
        // e.g. episode.mkv.m3u8 and episode.mkv_0.m3u8. Match the whole
        // stem and directory. Never manufacture or transfer URL parameters.
        const roots=items.filter(l=>l.kind==='hls' && /\.mkv\.m3u8$/i.test(new URL(l.url).pathname));
        if(roots.length!==1)return;
        const u=new URL(roots[0].url);
        const stem=u.pathname.slice(0,-5);
        if(items.every(l=>{
            if(l===roots[0])return true;
            const child=new URL(l.url);
            return child.origin===u.origin && child.pathname.startsWith(stem) &&
                /^[_-]\d+(?:-\d+)?\.m3u8$/i.test(child.pathname.slice(stem.length));
        }))return roots[0];
        return;
    }
    if(masters.length!==1)return;
    const folder=new URL('.',masters[0].url).href;
    if(items.every(l=>l.kind==='hls' && l.url.startsWith(folder)))return masters[0];
}

export function picturePlaylist(box:Element,entries:FrameList[]) {
    if(!box.isConnected || box.getRootNode()!==document ||
        box.closest('[data-drm],[data-encrypted],[data-advertisement],.ad-showing,.ad-interrupting'))return;
    const declared=['data-hls-url','data-dash-url','data-m3u8','data-mpd'].map(key=>box.getAttribute(key)).filter(Boolean);
    if(declared.length)return uniquePlaylist(declared.flatMap(raw=>{
        if(!raw)return [];
        const u=webUrl(raw,location.href);
        const item=u && listedResource(u.href);
        return item?[item]:[];
    }));
    if([...document.querySelectorAll('video')].some(v=>!box.contains(v) && (v.currentSrc || v.src || v.srcObject)))return;
    if([...document.querySelectorAll(':is('+layeredPlayers+') canvas')]
        .some(c=>!box.contains(c)))return;
    return uniquePlaylist(entries);
}
