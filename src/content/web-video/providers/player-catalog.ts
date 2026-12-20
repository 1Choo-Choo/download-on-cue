import { phClipId, phPath } from '../../../shared/ph-media';
import type { DeclaredSource } from '../../../shared/web-video';

// Called only from the isolated right-click probe. Read JSON as data. Never
// evaluate inline scripts or operate the site's player or quality controls.
export type Definition = {
    format?:unknown; videoUrl?:unknown; quality?:unknown; height?:unknown;
    fileSize?:unknown; filesize?:unknown; sizeBytes?:unknown; bitrateBps?:unknown;
    remote?:unknown; isVault?:unknown; drm?:unknown; encrypted?:unknown;
    isPremium?:unknown; isPrivate?:unknown; locked?:unknown; isPreview?:unknown;
    url?:unknown; label?:unknown; resolution?:unknown;
};
const maxBytes=256*1024;
const hls='application/vnd.apple.mpegurl';

// The configuration may be embedded in an assignment and contain nested
// arrays or brackets inside strings. Bound the scan and parse just the list.
export function definitions(text:string):Definition[][] {
    const lists:Definition[][]=[];
    const start=/\bmediaDefinitions?\b["']?\s*:\s*\[/gi;
    if(text.length>maxBytes) return lists;
    while (lists.length<8 && start.test(text)) {
        const offset=start.lastIndex-1;
        let depth=0, string=false;
        for(let i=offset;i<text.length;i++) {
            const c=text[i];
            if (string && c==='\\') {i++;continue;}
            if (c==='"') string=!string;
            if(string) continue;
            if (c==='[') depth++;
            if (c!==']' || --depth!==0) continue;
            try {
                const values=JSON.parse(text.slice(offset,i+1));
                if(Array.isArray(values)) lists.push(values.slice(0,32));
            } catch { /* Other declarations and the observed stream still work. */ }
            start.lastIndex=i+1;
            break;
        }
        if(depth) break;
    }
    return lists;
}

function address(raw:unknown,page:URL) {
    if(typeof raw!=='string' || !raw || raw.length>16384 || /\p{Cc}/u.test(raw)) return;
    try {
        const url=new URL(raw,page);
        if(url.protocol!=='https:' || url.port || url.username || url.password) return;
        url.hash='';
        return url;
    } catch { /* Invalid optional entry. */ }
}

function publicEntry(d:Definition) {
    return d && typeof d==='object' && !d.drm && !d.encrypted &&
        (!d.isVault || d.isVault==='0' || d.isVault==='false');
}

export function publicPhEntry(d:Definition) {
    const off=(v:unknown)=>!v || v==='0' || v==='false';
    return d && typeof d==='object' && [d.drm,d.encrypted,d.isVault,d.isPremium,d.isPrivate,d.locked,d.isPreview].every(off);
}

async function readList(url:string,ph:boolean) {
    const res=await fetch(url,{ credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        signal:AbortSignal.timeout(2400) });
    if(res.status!==200 || !res.body || Number(res.headers.get('content-length'))>maxBytes ||
        !/^(?:application\/(?:[\w.+-]+\+)?json|text\/(?:plain|json))(?:;|$)/i.test(res.headers.get('content-type') || '')) {
        await res.body?.cancel().catch(()=>{});
        return [];
    }
    const reader=res.body.getReader(),decoder=new TextDecoder();
    let bytes=0,text='';
    try {
        for (;;) {
            const { done,value }=await reader.read();
            if(done)break;
            bytes+=value.length;
            if(bytes>maxBytes)return [];
            text+=decoder.decode(value,{ stream:true });
        }
    } finally { await reader.cancel().catch(()=>{}); }
    const rows=JSON.parse(text+decoder.decode());
    const list=ph && !Array.isArray(rows) && publicPhEntry(rows) ?
        (rows.mediaDefinitions ?? rows.mediaDefinition ?? rows.qualityItems) : rows;
    return Array.isArray(list) ? list.slice(0,32) as Definition[] : [];
}

// Keep different players separate even when a server returns several clips.
export async function catalogSources(page:URL,id:string,texts:string[],extra:Definition[]=[]):Promise<DeclaredSource[]> {
    const ph=/(^|\.)pornhub\.(?:com|org)$/.test(page.hostname);
    const rt=/(^|\.)redtube\.com(?:\.br)?$/.test(page.hostname);
    if(page.protocol!=='https:' || page.port || (!ph && !rt) || !/^\d{1,20}$/.test(id)) return [];
    if(rt) {
        const watch=page.pathname.match(/^\/(\d+)\/?$/)?.[1] || page.searchParams.get('id');
        if(watch && watch!==id)return [];
    }
    const endpoints=new Map<string,string>();
    const choices=new Map<string,DeclaredSource>();
    const allowed=ph ? publicPhEntry : publicEntry;
    const locationOf=(d:Definition)=>address(d.videoUrl || (ph && d.url),page);
    const add=(d:Definition)=>{
        if(!allowed(d) || (!ph && d.remote) || choices.size>=16)return;
        const url=locationOf(d);
        if (!url || (ph ? phClipId(url)!==id : !url.hostname.endsWith('.rdtcdn.com')))return;
        const path=ph ? phPath(url)! : url.pathname;
        const type=ph && typeof d.format==='string' ? d.format.toLowerCase() : d.format;
        const playlist=(type==='hls' || (ph && (!type || type==='m3u8' || type===hls))) &&
            /^\/hls\/.+\.m3u8$/i.test(path);
        const file=(type==='mp4' || (ph && (!type || type==='video/mp4'))) &&
            /^\/videos\/.+\.mp4$/i.test(path);
        if(!playlist && !file)return;
        const value=d.quality ?? (ph ? d.label ?? d.resolution : undefined);
        const label=typeof value==='string' || typeof value==='number' ? String(value).trim() : '';
        const height=Number(/^\d{2,4}p?$/i.test(label) ? label.replace(/p$/i,'') : d.height);
        const bytes=Number(d.fileSize ?? d.filesize ?? d.sizeBytes);
        const bitrate=Number(d.bitrateBps);
        const source:DeclaredSource={ url:url.href,mime:playlist?hls:'video/mp4',
            height:Number.isInteger(height) && height>=72 && height<=8640 ? height:undefined };
        if(file && Number.isSafeInteger(bytes) && bytes>0)source.bytes=bytes;
        if(Number.isSafeInteger(bitrate) && bitrate>0 && bitrate<=1e10)source.bitrate=bitrate;
        const previous=choices.get(url.href);
        if(ph && previous) {
            source.height ||= previous.height;
            if(previous.bitrate)source.bitrate ||= previous.bitrate;
            if(previous.bytes)source.bytes ||= previous.bytes;
        }
        choices.set(url.href,source);
    };
    for(const d of [...extra,...texts.flatMap(text=>definitions(text).flat())]) {
        if (!allowed(d)) continue;
        if(ph) {
            const url=locationOf(d);
            if(url?.origin===page.origin && url.pathname==='/video/get_media' && url.search) {
                if(endpoints.size<2)endpoints.set(url.href,url.href);
            } else add(d);
            continue;
        }
        if (!d.remote) {add(d);continue;}
        // A player can link to a JSON list instead of a stream. Only accept
        // the site's own exact catalog endpoint with its original query.
        const url=address(d.videoUrl,page);
        if(!url || url.origin!==page.origin || !rt || (d.format!=='hls' && d.format!=='mp4') ||
            url.pathname!=='/media/'+d.format) continue;
        if(!endpoints.has(d.format)) endpoints.set(d.format,url.href);
    }
    const results=await Promise.all([...endpoints].map(async ([format,link])=>{
        try {
            return (await readList(link,ph)).filter(row=>ph || row?.format===format);
        } catch { return []; }
    }));
    for(const row of results.flat()) add(row);
    // Keep alternate files until the background verifies the playlists.
    // A denied master must not hide a working file at the same resolution.
    return [...choices.values()].sort((a,b)=>Number(b.mime===hls)-Number(a.mime===hls) ||
        (b.height || 0)-(a.height || 0));
}

export async function playerCatalog(video:HTMLVideoElement) {
    const player=video.closest('#player[data-video-id],#redtube-player[data-video-id]');
    const id=player?.getAttribute('data-video-id');
    if(!id || !player || video.closest('a[href],.mgp_adContainer,.mgp_adVideo,.mgp_adsWrapper'))return [];
    const texts:string[]=[];
    let budget=1024*1024;
    for(const node of [...player.querySelectorAll('script:not([src])')].slice(0,48)) {
        if(node.closest('[data-video-id]')!==player)continue;
        const text=node.textContent || '';
        if(text.length>maxBytes || !/mediaDefinitions?/i.test(text)) continue;
        if((budget-=text.length)<0)break;
        texts.push(text);
    }
    const sources=await catalogSources(new URL(location.href),id,texts);
    if(video.closest('[data-video-id]')!==player || player.getAttribute('data-video-id')!==id)return [];
    return sources;
}
