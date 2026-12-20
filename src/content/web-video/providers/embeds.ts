import type { DeclaredSource, SiteCatalog } from '../../../shared/web-video';
import { integer, jsonValue } from '../../../shared/player-data';
import { add, address, array, blocked, finish, maxText, mp4, playlist, positive, provider, type Row } from './common';

// TimedMediaHandler replaces the original with a blob. Match all three
// identities before offering the complete file, even on a page with previews.
export function commonsOriginal(page:URL,title:string,raw:string,description:string) {
    const file=address(raw,'commons');
    if(page.origin!=='https://commons.wikimedia.org' || !file || file.hostname!=='upload.wikimedia.org' ||
        !/^\/wikipedia\/commons\/[\da-f]\/[\da-f]{2}\/[^/]+\.(?:webm|ogv|mp4)$/i.test(file.pathname))return;
    const normalize=(s:string)=>s.normalize('NFC').replace(/ /g,'_');
    const name=normalize(title.replace(/^File:/i,''));
    try {
        if(normalize(decodeURIComponent(page.pathname))!=='/wiki/File:'+name ||
            normalize(decodeURIComponent(file.pathname.split('/').pop()!))!==name || /[\\/]/.test(name))return;
    } catch { return; }
    const dims=description.slice(0,1024).replace(/[\u00a0\u202f,](?=\d{3}\b)/g,'')
        .match(/\b(\d{2,5})\s*[×x]\s*(\d{2,5})\b/);
    return { url:file.href,mime:/\.ogv$/i.test(name)?'video/ogg':/\.webm$/i.test(name)?'video/webm':mp4,
        width:integer(dims?.[1],16384),height:integer(dims?.[2],16384) };
}

// Vimeo embeds often attach only a blob to the video while the configuration
// carries the full HLS master and sometimes a list of progressive files.
export function vimeo(data:Row,id:string,observed:string[]=[]):SiteCatalog {
    const video=data.video,request=data.request;
    if(!id || String(video?.id)!==id)return finish([]);
    if(video.drm || video.live_event?.status==='is_live' || request?.drm?.enabled || request?.drm?.asset)return blocked();
    const files=video.files || request?.files;
    const sources:DeclaredSource[]=[];
    if(files?.hls?.drm)return blocked();
    const hls=files?.hls;
    const cdns=hls?.cdns || {};
    const available=[cdns[hls?.default_cdn],...Object.values(cdns).slice(0,8)];
    // The selected embed may already be using a different advertised
    // mirror or codec-specific master. Stay within its signed URL list.
    for(const cdn of available) {
        if(!cdn || cdn.drm)continue;
        const seen=[cdn.url,cdn.avc_url,cdn.fallback_url].find(u=>observed.includes(u));
        if(seen)add(sources,'vimeo',seen,{},playlist);
        if(sources.length)break;
    }
    for(const cdn of available) {
        if(sources.length)break;
        if(!cdn || cdn.drm)continue;
        for(const url of [cdn.url,cdn.avc_url,cdn.fallback_url]) {
            add(sources,'vimeo',url,{},playlist);
            if(sources.length)break;
        }
    }
    for(const file of array(files?.progressive)) {
        if(file.mime && file.mime!==mp4)continue;
        const kbps=positive(file.bitrate,200000);
        add(sources,'vimeo',file.url,{ ...file,bitrate:kbps && kbps*1000 });
    }
    return finish(sources,video.duration);
}

export function daily(data:Row,id:string):SiteCatalog {
    if(!id || data.id!==id || data.error)return finish([]);
    if(data.live || data.is_live || data.drm || data.protected || data.private || data.protected_delivery ||
        data.is_password_protected || data.mode==='live' || data.stream_type==='live')return blocked();
    const sources:DeclaredSource[]=[];
    for(const [quality,entries] of Object.entries(data.qualities || {}).slice(0,24)) {
        for(const entry of array(entries)) {
            const type=String(entry.type || '').split(';')[0];
            const mime=/mpegurl/i.test(type)?playlist:type==='application/dash+xml'?type:mp4;
            if(mime===mp4 && type!==mp4)continue;
            add(sources,'daily',entry.url,{ ...entry,quality,bitrate:entry.bitrateBps },mime);
        }
    }
    return finish(sources,data.duration);
}

// A Dailymotion catalog can refer only to a redirector. Firefox may have
// already loaded the exact final manifest for the same video. Never copy
// path components or query parameters between the two addresses.
export function dailyObserved(result:SiteCatalog,id:string,observed:string[]):SiteCatalog {
    if(result.blocked || !/^x[a-z0-9]{4,14}$/i.test(id))return result;
    if(!result.sources.some(s=>s.mime===playlist &&
        address(s.url,'daily')?.hostname==='cdndirector.dailymotion.com'))return result;
    for(const raw of observed) {
        const u=address(raw,'daily');
        if(!u || u.hostname==='cdndirector.dailymotion.com' || !/\.m3u8$/i.test(u.pathname) ||
            /(?:^|\/)(?:live|ad|ads|preroll|segment)(?:\/|$)/i.test(u.pathname))continue;
        const match=u.pathname.split('/').some(s=>s===id || s===id+'.m3u8');
        const ids=['video','video_id'].map(k=>u.searchParams.get(k)).filter(Boolean);
        if((!match && !ids.length) || ids.some(v=>v!==id))continue;
        const direct=result.sources.filter(s=>s.url!==u.href &&
            (s.mime!==playlist || address(s.url,'daily')?.hostname!=='cdndirector.dailymotion.com'));
        return { ...result,sources:[{ url:u.href,mime:playlist },...direct].slice(0,16) };
    }
    return result;
}

export function adobeBridge(raw:string,id:string,src:string,duration?:number):SiteCatalog {
    if(!/^\d{1,12}$/.test(id) || raw.length>maxText)return finish([]);
    const at=/\bvar\s+bridge\s*=\s*(?=\{)/.exec(raw);
    if(!at)return finish([]);
    const data=jsonValue(raw,at.index+at[0].length);
    if(!data || String(data.humanID)!==id || String(data.viewBucketID)!==id)return finish([]);
    if(data.drm || data.isLive || data.video?.drm)return blocked();
    const files=array(data.sources);
    if(new Set(files.map(f=>f.videoID).filter(Boolean)).size!==1)return finish([]);
    const sources:DeclaredSource[]=[];
    let length;
    for(const file of files) {
        const url=address(file.src,'adobe');
        if(!file.videoID || !url || !/\.(?:webm|mp4|m3u8)$/i.test(url.pathname) ||
            file.format==='playlist' || file.videoOnly || file.isLive)continue;
        const ms=positive(file.duration);
        if(ms && duration && Math.abs(duration-ms/1000)>2)continue;
        if(ms)length=ms/1000;
        const kbps=positive(file.bitrate,200000);
        add(sources,'adobe',url.href,{ ...file,bitrate:kbps && kbps*1000 },
            /\.webm$/i.test(url.pathname)?'video/webm':mp4);
    }
    if(!sources.some(s=>s.url===src) && !(src.startsWith('blob:') && duration && length))return finish([]);
    return finish(sources,length);
}

// Only parse a bounded, valid JSON object. Never execute page scripts.
export function inlineVimeo(text:string) {
    if(text.length>maxText)return;
    const start=/\bplayerConfig\s*=\s*(?=\{)/.exec(text);
    if(!start)return;
    return jsonValue(text,start.index+start[0].length);
}

export async function dailyMetadata(id:string) {
    if(!/^x[a-z0-9]{4,14}$/i.test(id))return finish([]);
    const url='https://www.dailymotion.com/player/metadata/video/'+id;
    const response=await fetch(url,{ credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        signal:AbortSignal.timeout(3000) });
    if(!response.ok || !response.body || Number(response.headers.get('Content-Length'))>maxText ||
        !/^application\/(?:[\w.+-]+\+)?json\b/i.test(response.headers.get('Content-Type') || '')) {
        await response.body?.cancel().catch(()=>{});
        return finish([]);
    }
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let size=0,text='';
    try {
        for(;;) {
            const { done,value }=await reader.read();
            if(done)break;
            size+=value.length;
            if(size>maxText)return finish([]);
            text+=decoder.decode(value,{ stream:true });
        }
    } finally {await reader.cancel().catch(()=>{});}
    return daily(JSON.parse(text+decoder.decode()),id);
}

// Public Wistia embeds label MP4 deliveries .bin. Require the exact
// iframe identity, a completed public asset and a matching player.
export function wistiaEmbed(page:URL,src:string,duration:number,text:string):SiteCatalog {
    const id=page.pathname.match(/^\/embed\/iframe\/([a-z0-9]{10})\/?$/)?.[1];
    if(!id || page.protocol!=='https:' || provider(page.hostname)!=='wistia' || page.port || text.length>maxText)return finish([]);
    const init=/^\s*W\.iframeInit\(\s*(?=\{)/m.exec(text);
    if(!init)return finish([]);
    const data=jsonValue(text,init.index+init[0].length);
    if(data?.hashedId!==id || data.type!=='Video' || data.status!==2)return finish([]);
    if(data.protected!==false || data.drm || data.liveStreamEventDetails || data.embedOptions?.password ||
        data.embedOptions?.allowDownload===false || data.embed_options?.allow_download===false)return blocked();
    const seconds=positive(data.duration,86400);
    if(!seconds || !positive(duration,86400) || Math.abs(duration-seconds)>1)return finish([]);
    const sources:DeclaredSource[]=[];
    for(const asset of array(data.assets)) {
        if(asset.public!==true || asset.status!==2 || asset.ext!=='mp4' || asset.is_composite_layer ||
            !/^(?:original|[a-z0-9]+_mp4_video|iphone_video)$/.test(asset.type) ||
            !integer(asset.width,16384) || !integer(asset.height,16384))continue;
        const file=address(asset.url,'wistia');
        if(file?.hostname!=='embed-ssl.wistia.com' || !/^\/deliveries\/[a-f0-9]{40}\.(?:bin|mp4)$/.test(file.pathname))continue;
        add(sources,'wistia',file.href,{ ...asset,bytes:asset.size,bitrate:undefined });
    }
    if(!src.startsWith('blob:'+page.origin+'/') && !sources.some(s=>s.url===src))return finish([]);
    return finish(sources,seconds);
}
