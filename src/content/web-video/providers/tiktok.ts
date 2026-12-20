import type { DeclaredSource, SiteCatalog } from '../../../shared/web-video';
import { componentItem, fetchPost, tikItems, tikPost } from './tiktok-post';
import { add, address, array, blocked, finish, maxText, type Row } from './common';

// TikTok publishes mirrors per encoding. Keep one address per encoding,
// retaining declared byte counts and dimensions, including portrait video.
export function tiktok(item:Row,id:string):SiteCatalog {
    if(!id || String(item?.id)!==id || !item.video)return finish([]);
    const v=item.video;
    if(v.drm || item.privateItem || item.is_private || item.isLive || item.is_live || v.isDRM || v.is_drm)return blocked();
    const sources:DeclaredSource[]=[];
    for(const f of array(v.bitrateInfo || v.bit_rate)) {
        const part=f.PlayAddr || f.playAddr || f.play_addr;
        const urls=part?.UrlList || part?.urlList || part?.url_list;
        if(!part || Number(f.DrmType || f.drm_type)>0 || Number(f.IsBytevc2 || f.is_bytevc2)>0 ||
            f.drm || part.drm || !Array.isArray(urls))continue;
        const link=urls.slice(0,8).find((s:unknown)=>address(s,'tiktok'));
        const quality=String(part.UrlKey || part.url_key || f.GearName || '').match(/(?:^|_)(\d{3,4})p(?:_|$)/i)?.[1];
        const portrait=v.width>0 && Number(v.height)>Number(v.width);
        add(sources,'tiktok',link,{ width:part.Width || part.width || f.Width || (portrait?quality:undefined),
            height:part.Height || part.height || f.Height || (!portrait?quality:undefined),quality,
            bytes:part.DataSize ?? part.data_size,bitrate:f.Bitrate ?? f.BitRate ?? f.bit_rate });
    }
    if(!sources.length) {
        const addr=v.playAddr || v.play_addr;
        if(addr?.drm || addr?.is_drm || Number(addr?.drm_type)>0)return blocked();
        const raw=addr?.UrlList || addr?.url_list || addr?.urlList;
        const links=Array.isArray(raw) ? raw.slice(0,8).filter((s:unknown)=>address(s,'tiktok')).slice(0,1) :
            Array.isArray(addr)?array(addr).map(x=>x.src):[addr];
        const quality=String(addr?.UrlKey || addr?.url_key || v.ratio || '').match(/(?:^|_)(\d{3,4})p(?:_|$)/i)?.[1];
        for(const link of links) add(sources,'tiktok',link,{ width:addr?.Width || addr?.width || v.width,
            height:addr?.Height || addr?.height || v.height,quality,bytes:addr?.DataSize || addr?.data_size || v.dataSize || v.size });
    }
    return finish(sources,v.duration);
}

export async function selectedTikTok(video:HTMLVideoElement,page:URL):Promise<SiteCatalog> {
    const link=tikPost(video,page);
    const item=componentItem(video,link);
    const post=link || (item ? { id:item.id,path:undefined } : undefined);
    const candidates:Row[]=item ? [item] : [];
    let bytes=6*1024*1024;
    for(const script of [...document.querySelectorAll(
        'script#__UNIVERSAL_DATA_FOR_REHYDRATION__,script#SIGI_STATE,script#__NEXT_DATA__,script[type="application/json"]:not([src])')].slice(0,32)) {
        const text=script.textContent;
        if(!text || text.length>maxText || (bytes-=text.length)<0)continue;
        if(post && !text.includes(post.id))continue;
        try {candidates.push(...tikItems(JSON.parse(text),post,video.poster));} catch { /* invalid JSON */ }
    }
    const best=(items:Row[])=>{
        if(!post && new Set(items.map(item=>String(item.id))).size!==1)return;
        return items.map(item=>({ ...tiktok(item,post?.id || String(item.id)),clipId:String(item.id) }))
            .sort((a,b)=>Number(!!b.blocked)-Number(!!a.blocked) || b.sources.length-a.sources.length)[0];
    };
    const local=best(candidates);
    if(local?.blocked || (local && local.sources.length>1))return local;
    if(post?.path && (!local?.sources.length || page.pathname!==post.path)) {
        const remote=best(await fetchPost(page,post).catch(()=>[]));
        if((tikPost(video,new URL(location.href))?.id || componentItem(video)?.id)!==post.id)return { changed:true,sources:[] };
        if(remote && (remote.blocked || remote.sources.length>(local?.sources.length || 0)))return remote;
    }
    if(local?.sources.length)return local;
    // A clicked TikTok MediaSource is still usable for optional playback
    // recording. Do not replace it with an unrelated tab-wide stream.
    return { sources:[],isolated:video.currentSrc.startsWith('blob:') && document.querySelectorAll('video').length>1,
        clipId:post?.id };
}
