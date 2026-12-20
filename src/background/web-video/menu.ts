import { fileExtension, isPlaylist, mediaUrl, type MediaDetails, webUrl } from '../../shared/web-video';
import { detected } from './detect';
import { hasStream, unavailable, youtubeChoices } from '../../stream/youtube';
import { inspectPlayer } from './probe';
import { openStream } from './jobs';

export const webItem = 'web-download-video';
export const tabItem = 'web-tab-video';
export function createWebItem(menus: typeof browser.menus) {
    menus.create({
        id: tabItem, title: 'Download video from tab', visible: false, contexts: ['tab'],
        documentUrlPatterns: ['http://*/*', 'https://*/*']
    });
    menus.create({
        id: webItem, title: 'Download video', visible: false, contexts: ['all'],
        viewTypes: ['tab'], documentUrlPatterns: ['http://*/*', 'https://*/*']
    });
}
function reserved(raw?: string) {
    const host = webUrl(raw)?.hostname;
    return host === 'www.instagram.com' || host === 'www.threads.com';
}

// Firefox redacts the page URL on sites without host access. Contexts remain
// available. Recheck the actual URLs on click before doing any work.
export function webCommand(info: browser.menus._OnShownInfo, tab?: browser.tabs.Tab) {
    if (tab?.id == null || tab.incognito || [tab.url, info.pageUrl, info.frameUrl].some(reserved)) return;
    if (info.contexts?.includes('tab')) return tabItem;
    if (info.contexts?.includes('video')) return webItem;
}

// Page, image or link contexts may be transparent player overlays.
// Require a matching trusted event in the exact frame before showing the item.
export async function webOverlay(info: browser.menus._OnShownInfo & { frameId?: number }, tab?: browser.tabs.Tab) {
    // Firefox can withhold both URLs until the user activates the item.
    // The isolated script must still confirm the exact trusted target.
    const page = info.frameUrl || info.pageUrl;
    if (tab?.id == null || tab.incognito || info.targetElementId == null ||
        (page && !webUrl(page)) || [tab.url, info.pageUrl, info.frameUrl].some(reserved)) return false;
    try {
        return true === await browser.tabs.sendMessage(tab.id,
            { type: 'web-player-probe', targetId: info.targetElementId }, { frameId: info.frameId ?? 0 });
    } catch { return false; }
}

// Match complete IDs, so a similar name, a fragment or an earlier post
// cannot replace the selected RedGIFs clip.
export function matchesClip(raw:string,clip?:string) {
    const url=webUrl(raw);
    if (!clip || !url || url.protocol!=='https:' || !/(^|\.)redgifs\.com$/.test(url.hostname) ||
        ['range','sq','bytestart','byteend'].some(k=>url.searchParams.has(k))) return false;
    if (url.hostname==='api.redgifs.com') {
        const id=url.pathname.match(/^\/v2\/gifs\/([a-z0-9]{6,96})\/(?:hd|sd|mobile|master|\d{2,4}p?)\.m3u8$/i)?.[1];
        if (id) return id.toLowerCase()===clip.toLowerCase();
    }
    const slug=url.pathname.match(/\/([a-z0-9]{6,96})(?:[-_.](?:mobile|hd|sd|poster|thumb|silent|\d+p))*\.(mp4|webm|m3u8)$/i)?.[1];
    return slug?.toLowerCase()===clip.toLowerCase();
}

// Only the two site-defined playback renditions for the selected clip.
// Keep a matching observed URL as issued. Do not copy its query to another
// quality or advertise anything until its playlist has been validated.
export function clipPlaylists(id:string,sources:string[]) {
    if (!/^[a-z0-9]{6,96}$/i.test(id)) return [];
    return ['hd','sd'].map(tier=>{
        const path='/v2/gifs/'+id.toLowerCase()+'/'+tier+'.m3u8';
        return sources.find(s=>{
            const u=webUrl(s);
            return u?.origin==='https://api.redgifs.com' && u.pathname.toLowerCase()===path && matchesClip(s,id);
        }) || 'https://api.redgifs.com'+path;
    });
}

const busy = new Set<string>();
export async function downloadWebVideo(info: browser.menus.OnClickData, tab?: browser.tabs.Tab, previews=true) {
    const byTab = info.menuItemId === tabItem;
    const isMedia = info.mediaType === 'video';
    if (tab?.id == null || tab.incognito || (!byTab && !isMedia && info.targetElementId == null) || !webUrl(info.pageUrl) ||
        [info.pageUrl, info.frameUrl, tab.url].some(reserved)) return;
    const frameId = info.frameId ?? 0;
    const direct = isMedia ? info.srcUrl : undefined;
    const key = [tab.id, frameId, info.targetElementId ?? direct].join('/');
    if (busy.has(key)) return;
    busy.add(key);
    const title = tab.title && !/^https?:/i.test(tab.title) ? tab.title.slice(0, 300)
        : (webUrl(info.frameUrl) || webUrl(info.pageUrl)!).hostname;
    const documentUrl = info.frameUrl || info.pageUrl!;
    const base = { title,host:new URL(documentUrl).hostname,pageKey:'',thumbnail:undefined as string|undefined,details:undefined as MediaDetails | undefined };
    const fail = (error: string) => openStream({ ...base, sources: [], error });
    try {
        let result: Awaited<ReturnType<typeof inspectPlayer>> | undefined;
        const targetId = byTab ? null : info.targetElementId;
        if (targetId !== undefined) {
            try {
                const [entry] = await browser.scripting.executeScript({
                    target: { tabId: tab.id, frameIds: [frameId] },
                    // Firefox typings omit the serialized function's return value.
                    func: inspectPlayer as (...args: Parameters<typeof inspectPlayer>) => void,
                    args: [targetId, direct || '', documentUrl, previews],
                });
                result = entry?.result;
            } catch { /* Cross-origin frames may only expose Firefox's media URL. */ }
        }
        if (!result && (byTab || !webUrl(direct))) {
            return await fail('Firefox cannot identify the selected player. Right-click it on its own page.');
        }
        if (result?.error) return await fail(result.error);
        base.details=result?.details;
        base.thumbnail=previews ? result?.thumbnail : undefined;
        const redgifs=/(^|\.)redgifs\.com$/.test(base.host);
        const clip=result?.clip;
        if (redgifs && clip) base.title='RedGIFs - '+clip;
        base.pageKey=[tab.id,frameId,clip || result?.youtubeId || result?.playerSrc || direct || documentUrl].join('/');
        if (result?.local) return await openStream({ ...base,sources:[],local:result.local });
        const url = webUrl(result?.src || (result?.tile || result?.scoped ? undefined : direct));
        const network = detected(tab.id,frameId,documentUrl);
        const metadata:Record<string,MediaDetails>={};
        const kinds:Record<string,string>={};
        const sources:string[]=[];
        for(const m of result?.manifests || [])kinds[m.url]=m.kind;
        let insecure=false;
        function include(raw:string, mime?:string, height?:number) {
            const u=webUrl(raw) && mediaUrl(raw,documentUrl);
            if(!u && webUrl(raw)?.protocol==='http:')insecure=true;
            if(!u || reserved(u.href) || sources.includes(u.href) ||
                /\.(ts|m4s|m4a|mp3|aac|cmfv|cmfa|html?|json)$/i.test(u.pathname))return;
            const observed=network.find(r=>r.url===u.href);
            const isDash=kinds[u.href]==='dash' || observed?.kind==='dash' || /\.mpd$/i.test(u.pathname) || mime==='application/dash+xml';
            const isHls=kinds[u.href]==='hls' || observed?.kind==='hls' || /\.m3u8$/i.test(u.pathname) || /mpegurl/i.test(mime||'');
            if(/\.xml$/i.test(u.pathname) && !isDash && !isHls)return;
            const ext=fileExtension(u) || (mime==='video/webm' || observed?.kind==='webm' ? 'webm' :
                mime==='video/ogg' || observed?.kind==='ogv' ? 'ogv' : mime==='video/quicktime' ? 'mov' : 'mp4');
            const current=u.href===url?.href;
            kinds[u.href]=isDash?'dash':isHls?'hls':ext;
            const declared=result?.alternatives?.find(a=>a.url===raw);
            metadata[u.href]={ bytes:observed?.bytes || declared?.bytes,bitrate:declared?.bitrate,qualityName:declared?.qualityName,
                height:(current && base.details?.height) || height, width:(current ? base.details?.width : undefined) || declared?.width };
            sources.push(u.href);
        }
        if (redgifs && url && clip && !matchesClip(url.href,clip) &&
            /\.(mp4|webm|m3u8)$/i.test(url.pathname) &&
            /(^|\.)redgifs\.com$/.test(url.hostname)) {
            return await fail('This feed item changed. Right-click the playing clip again.');
        }
        if (url) {
            const declared=result?.alternatives?.find(option=>option.url===url.href);
            include(url.href,result?.mime,declared?.height);
            if(!sources.length && !insecure) return await fail('This source is not a complete video file.');
            for (const option of result?.alternatives || []) {
                if (redgifs && !matchesClip(option.url,clip)) continue;
                const other=webUrl(option.url);
                if(other && (option.mime || fileExtension(other) || isPlaylist(other))) {
                    include(option.url,option.mime,option.height);
                }
            }
        }
        const origin = webUrl(info.frameUrl || info.pageUrl)?.origin;
        const playback = result?.playback && { ...result.playback, tabId: tab.id, frameId };
        const playlistOrigin = origin && /(^|\.)pornhub\.(?:com|org)$/.test(new URL(origin).hostname) ?
            origin : undefined;
        if (result?.youtubeId && origin && /(^|\.)youtube(?:-nocookie)?\.com$/.test(new URL(origin).hostname)) {
            const youtubeId = result.youtubeId;
            let sources: string[] = [];
            let pairs: import('../../shared/web-video').TrackPair[] = [];
            try {
                const [entry] = await browser.scripting.executeScript({
                    target: { tabId: tab.id, frameIds: [frameId] }, world: 'MAIN',
                    func: (() => {
                        const player = document.querySelector('#movie_player,#shorts-player') as
                            (Element & { getPlayerResponse?(): unknown }) | null;
                        const initial = (window as Window & { ytInitialPlayerResponse?: unknown }).ytInitialPlayerResponse;
                        return [player?.getPlayerResponse?.(), initial].map(raw => {
                            const data = raw as { videoDetails?: object; playerConfig?: {mediaCommonConfig?: {mediaUstreamerRequestConfig?: {videoPlaybackUstreamerConfig?: string}}}; streamingData?: object; playabilityStatus?: object } | undefined;
                            if (data) return { config: data.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig,
                                videoDetails: data.videoDetails, playabilityStatus: data.playabilityStatus,
                                streamingData: data.streamingData };
                        });
                    }) as () => void
                });
                const [current, initial] = (entry?.result ?? []) as unknown as unknown[];
                if (unavailable(current ?? initial)) return await fail('The player reports live, restricted or protected media.');
                const observations = () => [...detected(tab.id!,frameId,documentUrl),...(result?.observed || [])];
                const responses = [current,initial];
                ({ pairs, sources } = youtubeChoices(responses,youtubeId,playback?.duration,observations()));
                // A menu can open before the media response arrives. Give the
                // selected player's initial request a short, bounded window.
                if (!pairs.some(p=>p.sabr) && !sources.length && hasStream(responses,youtubeId)) {
                    for (let i=0;i<6;i++) {
                        await new Promise(resolve=>setTimeout(resolve,200));
                        ({ pairs, sources } = youtubeChoices(responses,youtubeId,playback?.duration,observations()));
                        if (pairs.some(p=>p.sabr)) break;
                    }
                }
            } catch { /* A page can withhold its player metadata. */ }
            return await openStream({ ...base, playback, pairs, sources, youtubeId });
        }
        if (redgifs) {
            for(const raw of [...network.map(r=>r.url),...result?.sources || []]) {
                if (!matchesClip(raw,clip)) continue;
                const address=new URL(raw);
                if (!sources.some(s=>new URL(s).pathname.toLowerCase()===address.pathname.toLowerCase())) include(raw);
            }
            if (clip) {
                if (sources.length===1 && !isPlaylist(new URL(sources[0])) && !url) {
                    Object.assign(metadata[sources[0]],base.details);
                }
                const tiers=clipPlaylists(clip,sources);
                for(const src of tiers) include(src);
                sources.sort((a,b)=>Number(tiers.includes(b))-Number(tiers.includes(a)));
            }
        } else if (!url) {
            for (const candidate of result?.sources || []) {
                const option=result?.alternatives?.find(a=>a.url===candidate);
                include(candidate,option?.mime,option?.height);
            }
            if (!sources.length && !result?.scoped) {
                const playlists=network.filter(r=>r.kind==='hls' || r.kind==='dash');
                for (const r of (playlists.length ? playlists : network.filter(r=>r.kind!=='sabr' && r.kind!=='yt-file'))) {
                    include(r.url);
                }
            }
        }
        if (insecure && !sources.length && !playback && !result?.request && !result?.pairs?.length)
            return await fail('This video uses an insecure address. Open the HTTPS version and try again.');
        if (!sources.length && !playback && !result?.request && !result?.pairs?.length) return await fail(frameId ?
            'Open the embedded video in its own tab, start playback and try again.' :
            'No downloadable file or playlist was found. Start playback on the video’s own page and try again.');
        const parentLists:string[]=[];
        if (!redgifs && !playlistOrigin && !(result?.scoped && result.requireVod)) {
            // Observed MIME types also identify playlists without a suffix.
            const candidates=new Set(result?.parents || []);
            for(const n of network) if(n.kind==='hls' || n.kind==='dash') {
                kinds[n.url] ||= n.kind;
                candidates.add(n.url);
            }
            for(const address of candidates) if(!sources.includes(address)) parentLists.push(address);
        }
        await openStream({ ...base, sources, playback, playlistOrigin, kinds, metadata,
            pairs:result?.pairs,request:result?.request,
            redClip:redgifs ? clip : undefined, catalog:result?.catalog, requireVod:result?.requireVod, parentLists });
    } catch {
        await fail('Firefox could not start this download. Reload the video and try again.');
    } finally {
        setTimeout(() => busy.delete(key), 1200);
    }
}
