import { domain, integer } from './player-data';
import { webUrl, type DeclaredSource } from './web-video';

type Row=Record<string,any>;
type Selected={ src:string; poster:string; seconds:number; single:boolean; id?:string; seen:string[] };
const hls='application/vnd.apple.mpegurl', dash='application/dash+xml', mp4='video/mp4';
const sites={
    bild:['bild.de','bild.cdn.content-discovery.video'],
    dzen:['dzen.ru','dzeninfra.ru','yandex.net','yandex.ru','yandexcloud.net','yastatic.net','yandexvideo.net'],
    qq:['qq.com','qpic.cn','qcloud.com','gtimg.com'],
    vk:['vk.com','vk.ru','vkvideo.ru','vkuser.net','userapi.com','vk-cdn.net','mycdn.me','vkuseraudio.net','vkuserlive.net'],
    naver:['naver.com','naver.net','pstatic.net','navercorp.com','navercloud.com','ntruss.com'],
    weibo:['weibo.com','weibo.cn','weibocdn.com','sinaimg.cn','sina.com.cn'],
    rednote:['xhscdn.com','rednote.com','xiaohongshu.com','xhslink.com'],
    rutube:['rutube.ru','rutubelist.ru','rutubecdn.ru'],
    kick:['kick.com','kickcdn.com','playback.live-video.net'],
    sohu:['sohu.com','itc.cn','sohucs.com','v-56.com']
};
export type Site=keyof typeof sites;
export function publishedSite(host:string):Site|undefined {
    if(domain(host,'vk.ru') || domain(host,'vk.com') || domain(host,'vkvideo.ru'))return 'vk';
    if(domain(host,'rednote.com') || domain(host,'xiaohongshu.com'))return 'rednote';
    if(domain(host,'weibo.cn'))return 'weibo';
    for(const key of Object.keys(sites) as Site[])if(domain(host,sites[key][0]))return key;
}
const fields=['isLive','live','is_live','is_live_stream','drm','encrypted','is_drm','isDRM','isEncrypted','isProtected',
    'protected','isPaid','isPremium','is_private','private','restricted','is_preview','isPreview','isAd','is_ad',
    'is_livestream','is_paid','is_hidden','is_blocked','is_deleted','isPaidContent','is_vip_only','requiresSubscription','is_vip','need_login','need_vip','keySystems','licenseUrl','contentProtection',
    'audioOnly','videoOnly','video_only','audio_only','is_audio'];
export const denied=(r:Row)=>fields.some(k=>r[k] && r[k]!=='false' && r[k]!=='0') || r.isAccessibleForFree===false ||
    r.isAccessibleForFree==='false' || r.is_public===false || r.has_audio===false || r.hasAudio===false ||
    /^(?:live|advertisement|preview|trailer|audio)$/i.test(String(r.type || r.kind || ''));
export const rows=(v:unknown):Row[]=>Array.isArray(v)?v.slice(0,40).filter(e=>e && typeof e==='object'):[];
const idString=(v:unknown)=>typeof v==='string' || typeof v==='number'?String(v):'';
export const seconds=(n:unknown)=>typeof n==='number' || typeof n==='string' ? (Number(n)>0 && Number(n)<86400?Number(n):0):0;
const dimension=(value:unknown)=>{
    const n=integer(value,16384);
    return n && n>=72?n:undefined;
};

function links(site:Site,row:Row) {
    const list:DeclaredSource[]=[];
    const add=(raw:unknown,f:Row={},kind='')=>{
        if(typeof raw!=='string' || !raw || raw.length>16384 || list.length>=16 || denied(f))return;
        const u=webUrl(raw.startsWith('//')?'https:'+raw:raw);
        if(!u || u.protocol!=='https:' || u.port || !sites[site].some(d=>domain(u.hostname,d)) ||
            /\.(?:m4a|aac|flv|ts|m4s|cmfv|mp3|json|js|html?|webp|jpe?g|png|gif)$/i.test(u.pathname) ||
            /(?:^|[/_.-])(?:ads?|preroll|preview|trailer|audio|seg(?:ment)?|init|chunk|frag(?:ment)?)(?:\d|[_./-])/i.test(u.pathname) ||
            ['range','sq','bytestart','byteend'].some(k=>u.searchParams.has(k)) || list.some(s=>s.url===u.href))return;
        const type=String(f.mime || f.mimeType || f.format || f.type || kind).toLowerCase();
        if(/audio|video[-_]?only|image|flv/.test(type))return;
        const mime=/\.m3u8$/i.test(u.pathname) || /mpegurl|^hls$|m3u8/.test(type)?hls:
            /\.mpd$/i.test(u.pathname) || /^(?:application\/dash\+xml|dash|mpd)$/.test(type)?dash:
            /\.mp4$/i.test(u.pathname) || /^(?:video\/)?mp4$/.test(type) || kind===mp4 && /^(?:video|\d+)$/.test(type)?mp4:'';
        if(!mime)return;
        const quality=String(f.quality_desc || f.quality || f.label || f.definition || f.encodingOption?.name || '')
            .match(/(?:^|\D)(\d{3,4})p?(?:\b|_)/i)?.[1];
        list.push({ url:u.href,mime,height:dimension(f.height || f.videoHeight || f.encodingOption?.height || quality),
            width:dimension(f.width || f.videoWidth || f.encodingOption?.width),
            bytes:mime===mp4?integer(f.size || f.sizeBytes || f.fileSize || f.file_size):undefined,
            bitrate:integer(f.bitrateBps || f.avgBitrate || f.bitrate || f.bandwidth,1e10) });
    };
    if(site==='bild') {
        const id=idString(row.id);
        if(!/^[a-f0-9]{24}$/.test(id) || !row.sourceConfig || row.premiumEntitlements?.length || denied(row.sourceConfig))return [];
        const root='https://hds.ak.token.bild.de/'+id+',delivery=';
        if(row.sourceConfig.hls===root+'hls')add(row.sourceConfig.hls,{},hls);
        for(const v of rows(row.sourceConfig.progressive))if(v.url===root+'pmd')add(v.url,v);
    } else if(site==='weibo') {
        const media=row.page_info?.media_info || row.media_info || row;
        if(denied(media) || row.page_info && denied(row.page_info))return [];
        for(const entry of rows(media.playback_list)) {
            const f=entry.play_info;
            if(f && !denied(entry))add(f.url,f,mp4);
        }
        if(media.urls && typeof media.urls==='object' && !denied(media.urls)) {
            for(const [quality,url] of Object.entries(media.urls).slice(0,16)) {
                if(/(?:\d{3,4}p|mp4|^hd$|^sd$)/i.test(quality))add(url,{ quality },mp4);
            }
        }
        for(const key of ['stream_url','stream_url_hd','mp4_hd_url','mp4_sd_url','mp4_720p_mp4','mp4_1080p_mp4'])add(media[key],{ quality:key },mp4);
    } else if(site==='rednote') {
        const v=row.video || row,stream=v.media?.stream || v.media?.streams;
        if(denied(v) || !stream || denied(v.media) || denied(stream))return [];
        for(const key of ['h264','h265','av1'])for(const f of rows(stream[key])) {
            const before=list.length;
            add(f.masterUrl || f.master_url,f,mp4);
            const backups=f.backupUrls || f.backup_urls;
            if(before===list.length && Array.isArray(backups)) {
                for(const backup of backups.slice(0,4)){add(backup,f,mp4);if(before!==list.length)break;}
            }
        }
    } else if(site==='vk') {
        const files=row.files || row;
        if(denied(files))return [];
        for(const k of Object.keys(files).slice(0,160)) {
            const height=k.match(/^(?:url|cache|mp4_)(\d{3,4})$/)?.[1];
            if(height)add(files[k],{ height },mp4);
        }
        add(files.hls || files.hls_url || files.hls_manifest,{},hls);
        add(files.dash || files.dash_sep || files.dash_manifest,{},dash);
    } else if(site==='naver') {
        for(const v of rows(row.videos?.list))add(v.source,v,mp4);
        for(const v of rows(row.streams)) {
            if(denied(v) || v.keys?.length)continue;
            add(v.source,v,'hls');
            for(const f of rows(v.videos))add(f.source,f,'hls');
        }
        for(const group of rows(row.AdaptationSet)) {
            if(denied(group) || group.ContentProtection || group.contentType==='audio')continue;
            for(const f of rows(group.Representation)) {
                if(f.ContentProtection || f.SegmentTemplate || f.SegmentBase)continue;
                add(f.BaseURL?.[0],f);
            }
        }
    } else if(site==='rutube') {
        const urls=row.video_balancer;
        if(!urls || denied(urls) || row.live_streams?.length || row.is_adult)return [];
        for(const [name,url] of Object.entries(urls).slice(0,12))add(url,{},name);
    } else if(site==='kick') {
        if(!row.playback_url?.vod && !row.source && !row.contentUrl)return [];
        add(row.playback_url?.vod || row.source || row.contentUrl);
    } else if(site==='qq') {
        for(const entry of rows(row.vl?.vi)) {
            if(denied(entry) || entry.drm_type>0 || entry.drmType>0 || entry.preview>0)continue;
            for(const part of rows(entry.ul?.ui)) {
                // Only complete published URLs, never a base path plus a generated key.
                if(denied(part))continue;
                add(part.url,entry);
                const relative=part.hls?.pt;
                if(typeof part.url==='string' && part.url.endsWith('/') && typeof relative==='string' &&
                    !denied(part.hls) && /^[\w./-]+\.m3u8(?:\?[^#]*)?$/i.test(relative) && !relative.includes('..')) {
                    const base=webUrl(part.url),target=base && webUrl(relative,base.href);
                    if(target && target.origin===base?.origin)add(target.href,{},hls);
                }
            }
        }
        for(const f of rows(row.videoList || row.transcodeList))add(f.url || f.playUrl,f);
        add(row.playUrl || row.videoUrl || row.hlsUrl);
    } else {
        // Dzen and Sohu sometimes publish a list of complete streams and
        // sometimes split each resolution into chunks. Do not flatten chunks.
        for(const field of ['streams','streamUrls','videoStreams','video_streams','sources','urls']) {
            const item=row[field];
            if(!item || typeof item!=='object' || denied(item))continue;
            for(const [key,f] of Object.entries(item).slice(0,32) as [string,any][]) {
                if(typeof f==='string')add(f,{},key);
                else if(Array.isArray(f)) {
                    if(f.length===1 && typeof f[0]==='string')add(f[0],{},key);
                } else if(f && typeof f==='object')add(f.url || f.src || f.streamUrl,f,key);
            }
        }
        add(row.hlsUrl || row.hls_url || row.hls || row.m3u8_url,{},hls);
        add(row.dashUrl || row.dash_url || row.dash,{},dash);
        add(row.contentUrl || row.content_url || row.videoUrl || row.mp4Url);
    }
    return list;
}

export function watchId(site:Site,page:URL) {
    const path=page.pathname;
    switch(site) {
        case 'vk':return (page.searchParams.get('z') || path).match(/(?:video|clip)-?\d+_(\d+)/)?.[1] ||
            (path==='/video_ext.php'?page.searchParams.get('id')?.match(/^\d+$/)?.[0]:undefined);
        case 'rednote':return path.match(/\/(?:explore|discovery\/item)\/([a-f\d]{24})(?:\/|$)/i)?.[1] ||
            page.searchParams.get('noteId')?.match(/^[a-f\d]{24}$/i)?.[0];
        case 'rutube':return path.match(/^\/(?:video|shorts|play\/embed)\/([a-f\d]{32})\/?$/i)?.[1];
        case 'kick':return path.match(/\/videos?\/([a-f\d-]{36})\/?$/i)?.[1];
        case 'dzen':return path.match(/\/(?:video\/watch|shorts|embed)\/([\w-]{8,64})/)?.[1];
        case 'qq':return path.match(/\/([a-z\d]{11})\.html$/i)?.[1] || page.searchParams.get('vid') || undefined;
        case 'naver':return path.match(/\/v\/(\d+)/)?.[1];
        case 'weibo':return path.match(/^\/(?:tv\/show|detail|status|\d+)\/([\w:]{6,32})\/?$/)?.[1];
    }
}

function identifiers(row:Row) {
    return [row.id,row.video_id,row.videoId,row.vid,row.noteId,row.aweme_id,row.object_id,row.oid,row.uuid,
        row.mid,row.bid,row.mblogid,row.idstr,row.note_id,row.stream_id,row.streamId,row.bvid,row.vl?.vi?.[0]?.vid,row.page_info?.object_id].map(idString).filter(Boolean);
}
function duration(row:Row) {
    const n=seconds(row.duration || row.lengthSeconds || row.media_info?.duration || row.page_info?.media_info?.duration);
    return n || seconds(Number(row.durationMs)/1000) || seconds(Number(row.video?.duration)/(Number(row.video?.duration)>=1000?1000:1));
}

export type PublishedGroup={ ids:string[]; posters:string[]; duration:number; options:DeclaredSource[] };

function posterKey(value:unknown) {
    if(typeof value!=='string' || value.length>4096)return '';
    const url=webUrl(value.startsWith('//')?'https:'+value:value);
    if(!url || url.protocol!=='https:' || url.pathname.length<6)return '';
    return url.origin+url.pathname;
}

// Extract only small, validated media groups. No raw page JSON, requests,
// comments, uploader information or headers leave the parser.
export function sourceGroups(site:Site,roots:Row[]) {
    const result:PublishedGroup[]=[];
    const queue=roots.slice(0,48);
    for(let i=0;i<queue.length && i<10000 && result.length<32;i++) {
        const node=queue[i];
        if(!node || typeof node!=='object' || denied(node))continue;
        if(site==='rutube' && (node.live_streams?.length || node.is_adult))continue;
        if(site==='weibo' && node.page_info && denied(node.page_info))continue;
        const options=Array.isArray(node)?[]:links(site,node);
        if(options.length) {
            const ids=identifiers(node).filter(id=>/^[\w:-]{1,96}$/.test(id));
            const posters=[node.poster,node.teaserImageUrl,node.cover,node.thumbnailUrl,node.thumbnail_url,
                node.cover?.urlDefault,node.cover?.url,node.page_info?.page_pic?.url,node.page_info?.page_pic,
                node.cover_url,node.firstFrameUrl,node.video?.cover?.urlDefault].map(posterKey).filter(Boolean);
            result.push({ ids,posters,duration:duration(node),options });
            continue;
        }
        for(const [key,value] of Object.entries(node).slice(0,800)) {
            if(queue.length>=10000)break;
            if(/^(?:ads?|advertising|related|recommendedVideos|next|preroll|poster|trailer|preview|audio|subtitles|comments)$/i.test(key))continue;
            if(value && typeof value==='object')queue.push(value);
            // Some public QQ responses embed the actual video object as a
            // JSON string. Never evaluate the surrounding script.
            if(site==='qq' && key==='vinfo' && typeof value==='string' && value.length<=524288 && value.startsWith('{')){
                try {queue.push(JSON.parse(value));} catch { /* Ignore malformed embedded data. */ }
            }
        }
    }
    return result;
}

// Select by the requested media identity, current source or matching poster.
// An exact time alone never identifies a feed item. A response observed on
// the page is not sufficient evidence that the user clicked that response.
export function publishedChoices(page:URL,selected:Selected,roots:Row[],recent:PublishedGroup[]=[]) {
    const site=publishedSite(page.hostname);
    if(!site || page.protocol!=='https:' || page.port || page.username || page.password ||
        /\/(?:live|livestream)(?:\/|$)/.test(page.pathname))return [];
    const watch=watchId(site,page);
    if(site==='kick' && !watch || site==='rutube' && page.searchParams.has('p'))return [];
    const isBlob=selected.src.startsWith('blob:'+page.origin+'/');
    const wanted=selected.id || (selected.single?watch:undefined);
    const matches=new Map<string,DeclaredSource[]>();
    const activePoster=posterKey(selected.poster);
    let rank=0;
    for(const group of [...sourceGroups(site,roots),...recent]) {
        const { options,ids,posters,duration:seconds }=group;
        const current=options.some(f=>f.url===selected.src);
        const seen=options.some(f=>selected.seen.includes(f.url));
        const exact=!!wanted && ids.includes(wanted);
        const poster=!!activePoster && posters.includes(activePoster);
        if(wanted && ids.length && !exact && (selected.id || !current))continue;
        const timed=seconds && selected.seconds && Math.abs(seconds-selected.seconds)<=Math.max(2,selected.seconds*.025);
        const bound=site==='bild' && ids.length && selected.seen.some(raw=>
            raw.startsWith('https://hds.ak.token.bild.de/'+ids[0]+',delivery='));
        if(!isBlob && !current && !(site==='weibo' && exact && (poster || timed)))continue;
        if(seconds && selected.seconds && !timed || site==='kick' && !exact)continue;
        const score=current?6:exact?5:poster?4:bound?3:selected.single && seen?2:
            (selected.single && timed && !wanted || site==='bild' && timed)?1:0;
        if(!score || score<rank)continue;
        if(score>rank)matches.clear();
        rank=score;
        const signature=options.map(o=>o.url).sort().join('\n');
        matches.set(signature,options);
    }
    // A player can first send the selected format and later its complete
    // list. Prefer the superset only when it covers every competing URL.
    const ranked=[...matches.values()].sort((a,b)=>b.length-a.length);
    if(!ranked.length || !ranked.every(list=>list.every(f=>ranked[0].some(s=>s.url===f.url))))return [];
    return [...ranked[0]].sort((a,b)=>(b.height || 0)-(a.height || 0));
}

