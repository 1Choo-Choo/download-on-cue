import { domain, metadataText } from '../../../shared/player-data';
import { webUrl } from '../../../shared/web-video';
import { rows, publishedSite, publishedChoices, seconds, watchId, denied, type PublishedGroup } from '../../../shared/published-sources';
import { inlineSettings, attributeSettings } from '../player-literals';
export { publishedSite, publishedChoices };
type Row=Record<string,any>;
const dash='application/dash+xml',hls='application/vnd.apple.mpegurl';

export async function publishedMedia(video:HTMLVideoElement,seen:string[],recent:PublishedGroup[]=[]) {
    const page=new URL(location.href),site=publishedSite(page.hostname);
    if(!site || page.protocol!=='https:' || page.port || video.mediaKeys || video.srcObject ||
        video.closest('[data-ad-id],.ad-showing,[data-advertisement],.ad-interrupting'))return [];
    const src=video.currentSrc || video.src,poster=video.poster;
    if(!src || !src.startsWith('https:') && !src.startsWith('blob:'+page.origin+'/'))return [];
    const owner=video.closest('[data-video-id],[data-note-id],[data-vid],[data-item-id],[data-mid],[data-mblogid],[data-oid]');
    let id=owner && (owner===video || owner.querySelectorAll('video').length===1) ?
        ['data-video-id','data-note-id','data-vid','data-item-id','data-mid','data-mblogid','data-oid'].map(k=>owner.getAttribute(k)).find(Boolean) || undefined:undefined;
    if(site==='vk' && id)id=id.match(/^(?:video)?-?\d+_(\d+)$/)?.[1] || id;
    if(!id && ['weibo','rednote','dzen','vk','qq','rutube'].includes(site)) {
        // Look for a local permalink. Stop before the container includes
        // any adjacent feed player, even if that player is currently hidden.
        let box:Element|null=video.parentElement;
        for(let i=0;box && i<7 && !box.matches('html,body,main');i++,box=box.parentElement){
            if(box.querySelectorAll('video').length!==1)break;
            const ids=new Set<string>();
            for(const link of [...box.querySelectorAll<HTMLAnchorElement>('a[href]')].slice(0,32)) {
                const anchor=webUrl(link.href);
                if(!anchor || anchor.protocol!=='https:' || publishedSite(anchor.hostname)!==site)continue;
                const value=watchId(site,anchor);
                if(value)ids.add(value);
            }
            if(ids.size){if(ids.size===1)id=[...ids][0];break;}
        }
    }
    if(id && site==='rednote' && !/^[a-f0-9]{24}$/i.test(id))id=undefined;
    const other=[...document.querySelectorAll('video')].filter(v=>v!==video && (v.currentSrc || v.src));
    const single=!other.length;
    const selected={ src,poster,single,id,seen,seconds:seconds(video.duration) };
    const roots:Row[]=[];
    let remaining=5*1024*1024,parsed=0;
    for(const tag of [...document.querySelectorAll('script:not([src])')].slice(0,100)) {
        const text=tag.textContent;
        if(!text || text.length>2097152 || !/video|\.mp4|\.m3u8|\.mpd|sourceConfig|\.xhscdn|playback_list|streams?|masterUrl|video_balancer|url\d{3}/i.test(text))continue;
        if((remaining-=text.length)<0 || ++parsed>24)break;
        if(/^\s*[[{]/.test(text)) {
            try { roots.push(JSON.parse(text)); } catch { /* Partial JSON is ignored. */ }
        } else {
            for(const root of inlineSettings(text))if(roots.length<48)roots.push(root);
        }
    }
    // Some VK pages use a data attribute instead of a state script.
    for(const el of [video,owner,video.closest('[data-params],[data-video-params],[data-player-config]')]) {
        if(!el || el!==video && el.querySelectorAll('video').length!==1)continue;
        for(const key of ['data-params','data-video-params','data-player-config']) {
            const raw=el.getAttribute(key);
            if(!raw)continue;
            const config=attributeSettings(raw);
            if(config && typeof config==='object')roots.unshift(config);
        }
    }
    const result=publishedChoices(page,selected,roots,recent);
    if(result.length || !single || !src.startsWith('blob:'))return result;
    const watch=watchId(site,page);
    if(site!=='rutube' || !watch || page.hostname!=='rutube.ru' || id && id!==watch ||
        !selected.seconds || page.searchParams.has('p'))return [];
    const text=await metadataText(page.origin+'/api/play/options/'+watch+'/',AbortSignal.timeout(2800));
    if(!text)return [];
    const options=JSON.parse(text);
    if(!options || options.error || options.is_deleted || options.is_hidden || options.is_blocked ||
        options.is_adult || options.is_paid || denied(options) || options.live_streams?.length ||
        options.video_id && options.video_id!==watch || options.id && options.id!==watch)return [];
    return publishedChoices(page,selected,[{ ...options,id:watch }]);
}

// Steam may fill the timing buffer before the first trailer starts.
// Keep only the application/trailer IDs, scoped to the current carousel.
function storeKey(raw:string) {
    const u=webUrl(raw);
    if(!u || u.protocol!=='https:' || u.port || !domain(u.hostname,'steamstatic.com'))return;
    return u.pathname.match(/^\/store_trailers\/(\d+\/\d+)\/[^/]+\/\d+\/.+\.(?:mpd|m3u8|m4s|mp4|ts)$/i)?.[1];
}
export function storeTrailers(page:URL,data:Row,active:string) {
    const app=page.pathname.match(/^\/app\/(\d+)(?:\/|$)/)?.[1];
    if(page.origin!=='https://store.steampowered.com' || !app || !active.startsWith(app+'/') || denied(data))return [];
    const matches=rows(data.trailers).filter(t=>!denied(t) &&
        (t.statsURL==='https://store.steampowered.com/app/trailerstats/'+active ||
            typeof t.hlsManifest==='string' && storeKey(t.hlsManifest)===active));
    if(matches.length!==1)return [];
    const t=matches[0];
    const entries=[t.hlsManifest,...(Array.isArray(t.dashManifests)?t.dashManifests.slice(0,5):[])]
        .filter((raw):raw is string=>typeof raw==='string' && raw.length<=16384 && storeKey(raw)===active);
    return entries.filter(s=>/\/(?:hls_\w+_master\.m3u8|dash_h264\.mpd)(?:\?|$)/.test(s))
        .map(url=>({ url,mime:new URL(url).pathname.endsWith('.mpd')?dash:hls }));
}
export function watchStoreTrailers() {
    let active='',page='';
    const observer=new PerformanceObserver(list=>{
        for(const { name } of list.getEntries()){
            if(name.length>16384 || !name.includes('/store_trailers/'))continue;
            const key=storeKey(name);
            if(key){active=key;page=location.href;}
        }
    });
    observer.observe({ type:'resource',buffered:true });
    window.addEventListener('pagehide',()=>{active='';});
    return async (video:HTMLVideoElement)=>{
        if(!active || page!==location.href || video.mediaKeys || video.srcObject ||
            !video.currentSrc.startsWith('blob:'+location.origin+'/') || !video.closest('[data-trailer-player]') ||
            document.querySelectorAll('[data-trailer-player] video').length!==1)return [];
        const raw=video.closest('[data-props]')?.getAttribute('data-props');
        if(!raw || raw.length>524288)return [];
        const data=JSON.parse(raw);
        if(!data || typeof data!=='object')return [];
        return storeTrailers(new URL(location.href),data,active);
    };
}
