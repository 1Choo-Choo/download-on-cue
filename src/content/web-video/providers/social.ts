import type { DeclaredSource, SiteCatalog } from '../../../shared/web-video';
import { integer, jsonValue } from '../../../shared/player-data';
import { add, address, array, blocked, finish, maxText, mp4, playlist, positive, type Row, type Selection, type Site } from './common';

function twId(raw:unknown) {
    if(typeof raw!=='string' || !/^https:\/\/(?:pbs|video)\.twimg\.com\//.test(raw))return;
    return raw.match(/^https:\/\/(?:pbs|video)\.twimg\.com\/(?:ext_tw_video|amplify_video|tweet_video)(?:_thumb)?\/(\d{5,25})(?:\/|[.?])/i)?.[1];
}

function pinAsset(raw:unknown) {
    if(typeof raw!=='string' || raw.length>16384 || !/^https:\/\/(?:v\d+|i)\.pinimg\.com\/videos\//i.test(raw))return;
    return raw.match(/\/([a-f\d]{32})(?:\.\d+)?\.(?:jpg|webp|mp4|m3u8)(?:[?#]|$)/i)?.[1];
}
// The current Pinterest player publishes a completed Relay response with
// a percent-encoded request description followed by a JSON data argument.
// Read only the data argument. Other pins on the page must not contribute.
export function pinterest(texts:string[],selection:Selection):SiteCatalog {
    const selected=pinAsset(selection.src) || pinAsset(selection.poster);
    const id=selection.id;
    if(!selected && !(id && /^\d{5,24}$/.test(id) && selection.src.startsWith('blob:')))return finish([]);
    const sources:DeclaredSource[]=[];
    const assets=new Set<string>();
    let remaining=8000,budget=maxText*3;
    for(const text of texts.slice(0,100)) {
        if(!text || text.length>maxText || (budget-=text.length)<0 || !text.includes('.pinimg.com/videos/'))continue;
        const call=/^\s*(?:window\.)?__PWS_RELAY_REGISTER_COMPLETED_REQUEST__\s*\(\s*"[^"\\]{1,65536}"\s*,\s*(?=\{)/.exec(text);
        let root;
        if(call)root=jsonValue(text,call[0].length);
        else try {root=JSON.parse(text);} catch {continue;}
        const stack=[root];
        while(stack.length && --remaining>0) {
            const row=stack.pop();
            if(!row || typeof row!=='object' || row.isAd || row.drm || row.isLive || row.isPrivate)continue;
            const media=row.videos;
            const schema=row['@type']==='VideoObject' && typeof row['@id']==='string';
            const pin=schema?row['@id'].match(/^https:\/\/(?:www\.)?pinterest\.com\/pin\/(\d+)\/?$/)?.[1]:
                String(row.entityId || row.id || '');
            if((media || schema) && (!id || pin===id) && !media?.drm) {
                const list=Object.values(media?.videoList || media?.video_list || {}).slice(0,24) as Row[];
                const urls=Array.isArray(media?.videoUrls)?media.videoUrls.slice(0,24):[];
                for(const entry of [...list,...urls.map((url:string)=>({ url })),{ url:schema?row.contentUrl:undefined }]) {
                    const key=pinAsset(entry?.url),u=address(entry?.url,'pinterest');
                    if(!key || (selected && key!==selected) || !u || !/^v\d+\.pinimg\.com$/.test(u.hostname) ||
                        !/\.(?:mp4|m3u8)$/i.test(u.pathname) || entry.isLive || entry.drm || entry.encrypted)continue;
                    assets.add(key);
                    const known=sources.find(s=>s.url===u.href);
                    if(known) {
                        known.height ||= integer(entry.height,16384);
                        known.width ||= integer(entry.width,16384);
                    } else add(sources,'pinterest',u.href,entry);
                }
            }
            for(const v of Object.values(row))if(v && typeof v==='object' && stack.length<2000)stack.push(v);
        }
    }
    if(assets.size!==1)return finish([]);
    sources.sort((a,b)=>Number(b.mime===playlist)-Number(a.mime===playlist));
    return finish(sources);
}

export function twitter(rows:Row[],selection:Selection):SiteCatalog {
    const key=twId(selection.src) || twId(selection.poster);
    const sources:DeclaredSource[]=[];
    let duration;
    for(const media of rows) {
        const info=media.video_info;
        if(!info || media.type==='animated_gif')continue;
        const variants=array(info.variants);
        if(!variants.some(v=>v.url===selection.src || (key && twId(v.url)===key)))continue;
        if(info.drm || info.encrypted || media.drm || media.is_live)return blocked();
        for(const v of variants) {
            if(key && twId(v.url)!==key)continue;
            if(v.content_type===mp4 || /mpegurl/i.test(v.content_type)) {
                add(sources,'twitter',v.url,v,v.content_type===mp4?mp4:playlist);
            }
        }
        const ms=positive(info.duration_millis);
        duration=ms && ms/1000;
    }
    if(key)for(const url of selection.history || []) {
        if(twId(url)!==key)continue;
        if(/\.m3u8(?:\?|$)/i.test(url))add(sources,'twitter',url,{},playlist);
        else if(/\/vid\/(?:avc1\/)?\d{2,5}x\d{2,5}\/(?!init|seg(?:ment)?|frag(?:ment)?|chunk)[\w-]+\.mp4(?:\?|$)/i.test(url))
            add(sources,'twitter',url);
    }
    return finish(sources,duration);
}

export function facebook(rows:Row[],selection:Selection):SiteCatalog {
    for (const video of rows) {
        const delivery=video.videoDeliveryLegacyFields || video;
        const low=delivery.browser_native_sd_url || delivery.playable_url || delivery.sd_src;
        const high=delivery.browser_native_hd_url || delivery.playable_url_quality_hd || delivery.hd_src;
        const links=[low,high].filter(u=>address(u,'facebook'));
        if(!links.length)continue;
        const id=String(video.videoId ?? video.video_id ?? video.id ?? delivery.id ?? '');
        if(delivery!==video && delivery.id && String(delivery.id)!==id)continue;
        if(selection.id && id && id!==selection.id)continue;
        if(!links.includes(selection.src) && !(id && selection.id===id))continue;
        if(video.is_live_streaming || video.is_drm_protected || video.drm || video.drm_info ||
            delivery.drm || delivery.encrypted)return blocked();
        const sources:DeclaredSource[]=[];
        if(high)add(sources,'facebook',high,{ qualityName:'HD' });
        if(low)add(sources,'facebook',low,{ qualityName:'SD' });
        const ms=positive(video.playable_duration_in_ms);
        return finish(sources,ms && ms/1000);
    }
    return finish([]);
}

export function socialData(site:Site,selection:Selection) {
    const selector=site==='twitter'?'script:not([src])':'script[type="application/json"]:not([src])';
    const rows:Row[]=[];
    let budget=4*maxText,nodes=25000;
    for(const script of [...document.querySelectorAll(selector)].slice(0,100)) {
        const text=script.textContent;
        if(!text || text.length>maxText || text.length>budget)continue;
        budget-=text.length;
        if(site==='facebook' && !/browser_native_(sd|hd)_url|playable_url|hd_src|sd_src/.test(text))continue;
        if(site==='twitter' && !text.includes('video_info'))continue;
        let data;
        try {
            const state=site==='twitter' && /\b__INITIAL_STATE__\s*=\s*(?=\{)/.exec(text);
            data=state?jsonValue(text,state.index+state[0].length):JSON.parse(text);
        } catch {continue;}
        const stack=[data];
        while(stack.length && --nodes>0) {
            const node=stack.pop();
            if(!node || typeof node!=='object')continue;
            if(node.videoDeliveryLegacyFields || node.video_info || node.playable_url || node.playable_url_quality_hd || node.browser_native_sd_url ||
                node.browser_native_hd_url || node.sd_src || node.hd_src) rows.push(node);
            for(const child of Object.values(node)) {
                // Keep delivery fields with the parent video's protection,
                // duration and ID. Do not reconsider them independently.
                if(child && child!==node.videoDeliveryLegacyFields && typeof child==='object' && stack.length<4096)stack.push(child);
            }
        }
        if(nodes<=0)break;
    }
    if(site==='twitter')return twitter(rows,selection);
    return site==='facebook'?facebook(rows,selection):finish([]);
}
