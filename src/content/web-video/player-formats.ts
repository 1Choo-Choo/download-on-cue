import { webUrl, type DeclaredSource } from '../../shared/web-video';
import { integer } from '../../shared/player-data';
import { attributeSettings, inlineSettings } from './player-literals';

type Row=Record<string,any>;
const maxBytes=2097152;
const mp4='video/mp4',hls='application/vnd.apple.mpegurl',dash='application/dash+xml';
const listKeys=new Set([
    'sources','source','mediasources','videosources','renditions','qualities','progressivestreams','videolist',
    'videourls','assets','encoding','encodings','videoqualities','files','formats','streams','streamurls',
    'videostreams','mp4streams','playerurls','playbacks','playbackurls','videolegacyencodings','videoassets',
    'variants','mediadefinition','mediadefinitions','streamingplaylists','resources','progressive','videoversions'
]);
const fileKeys=/^(?:(?:content|video|media|playback|stream|source|file|play|playlist|manifest|progressive)url|videosrc|fileuri|streamingsrc|(?:low|medium|high)qualityvideourl|(?:url|src|video|file|mp4)\d{2,4}p?|(?:hd|sd)src|(?:mp4|webm)(?:url|hd|sd)?)$/;
const hlsKey=/^(?:adaptivevideo)?(?:hls|m3u8)(?:master)?(?:playlist|manifest)?(?:url|src)?$/;
const dashKey=/^(?:adaptivevideo)?(?:dash|mpd)(?:manifests?)?(?:url|src)?$/;
const keyName=(name:string)=>name.replace(/[-_]/g,'').toLowerCase();
const check=/(?:source|rendition|qualities|stream|url|playback|variants|assets|encoding|files|formats|hls|dash|mp4|webm|mpd|m3u8|mediadefinition|video_list)/i;
const nonVideo=/(?:^|[-_. /])(?:ads?|advertising|audio|videoonly|audioonly|previews?|thumbnails?|storyboards?|trailers?|subtitles?|captions?|poster|image|live)(?:$|[-_. /])/i;
const exclusions=['key_systems','drm','is_drm','isDrm','isDRM','hasDrm','is_drm_protected','encrypted','isEncrypted',
    'protection','protected','isProtected','contentProtection','keySystems','keySystem','licenseUrl','license_url',
    'isLive','is_live','live','live_stream','is_livestream','isLiveBroadcast','isAd','is_ad','audioOnly','videoOnly','audio_only',
    'video_only','isPreview','is_preview','need_login','need_vip','requiresSubscription','remote','isVault'];
const missing=['hasAudio','hasVideo','has_audio','has_video','isAccessibleForFree'];
const text=(v:unknown)=>typeof v==='string' || typeof v==='number'?String(v):'';
const blocked=(item:Row)=>exclusions.some(k=>item[k]) || missing.some(k=>item[k]===false) ||
    /^false$/i.test(text(item.isAccessibleForFree)) ||
    nonVideo.test(text(item.type)) || nonVideo.test(text(item.kind)) || /^live$/i.test(text(item.status)) ||
    nonVideo.test(text(item['@type'])) || /^(?:AudioObject|ImageObject|LiveBroadcastEvent)$/i.test(text(item['@type']));

function sourceUrl(item:Row):unknown {
    return item.contentUrl || item.content_url || item.src || item.file || item.fileUrl || item.file_url || item.fileUri ||
        item.videoUrl || item.video_url || item.videoURL || item.sourceUrl || item.sourceURL || item.source_url ||
        item.url || item.Url || item.URL || item.publicUrl || item.playbackUrl || item.playback_url || item.streamUrl ||
        item.stream_url || item.playUrl || item.play_url || item.mediaUrl || item.media_url || item.playlistUrl ||
        item.streaming_src || (item.streamingLocations?.[0] && !blocked(item.streamingLocations[0]) &&
            item.streamingLocations[0].url) || item.stream;
}

function source(value:unknown,label:string,base:string):DeclaredSource|undefined {
    if(!value || typeof value!=='object' && typeof value!=='string')return;
    const item:Row=typeof value==='string'?{ url:value }:value;
    if(blocked(item) || nonVideo.test(label) || nonVideo.test(text(item.label)))return;
    const link=sourceUrl(item);
    if(typeof link!=='string' || !link || link.length>16384 || link.includes('\\') ||
        !/^(?:https?:|\/|\.{1,2}\/)|\.(?:mp4|m4v|m3u8|mpd|webm|mov|ogv)(?:[?#]|$)/i.test(link))return;
    const u=webUrl(link,base);
    if(!u || u.protocol!=='https:' || u.port || !u.hostname.includes('.') ||
        /(?:^|\.)(?:instagram\.com|threads\.com|localhost|local|internal|home\.arpa)\.?$|^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) ||
        /\.(?:m4s|ts|m4a|vtt|srt|mp3|aac|jpg|jpeg|html?|svg|json|xml|gif|png|webp|avif|cmfv|cmfa)$/i.test(u.pathname) ||
        /(?:^|[/_.-])(?:seg(?:ment)?|init|chunk|frag(?:ment)?)[\d_.-]/i.test(u.pathname) ||
        ['range','bytestart','byteend','sq'].some(k=>u.searchParams.has(k)))return;
    const hints=[item.type,item.mime,item.mimeType,item.mimetype,item.mime_type,item.MimeType,item.mediaType,item.contentType,item.content_type,
        item.encodingFormat,item.container,item.videoContainer,item.extension,item.format,item.stream_type,label]
        .map(k=>text(k).split(';',1)[0].trim().toLowerCase());
    if(hints.some(k=>/^(?:audio|image|text)\/|(?:audio|video)[-_]?only|^application\/(?:json|xml)/.test(k)))return;
    const mime=/\.m3u8$/i.test(u.pathname) || hints.some(k=>/mpegurl|^(?:hls|m3u8)$/.test(k))?hls:
        /\.mpd$/i.test(u.pathname) || hints.some(k=>/^(?:application\/dash\+xml|dash|mpd)$/.test(k))?dash:
        /\.webm$/i.test(u.pathname) || hints.some(k=>/^(?:video\/)?webm$/.test(k))?'video/webm':
        /\.mov$/i.test(u.pathname) || hints.includes('video/quicktime')?'video/quicktime':
        /\.ogv$/i.test(u.pathname) || hints.includes('video/ogg')?'video/ogg':
        /\.(mp4|m4v)$/i.test(u.pathname) || hints.some(k=>/^(?:video\/)?(?:mp4|m4v)$/.test(k))?mp4:'';
    if(!mime)return;
    const names=[item.label,item.quality,item.res,item.resolution?.label,item.resolution,item.displayName?.value,
        item.displayName,item.renditionValue,item.name,label].map(n=>text(n).trim());
    const match=names.map(s=>/(?:^|[^\d])(?:(\d{2,5})[x×])?(\d{2,4})p(?:\d{2,3})?(?:\b|_)/i.exec(s) ||
        /^(?:(\d{2,5})[x×])?(\d{2,4})$/i.exec(s)).find(Boolean);
    const dims=item.frameSize || item.dimensions || item.resolution;
    const rendition=u.hostname==='dms.licdn.com'?u.pathname.match(/\/mp4-(\d{2,4})p-/i)?.[1]:undefined;
    const height=integer(item.height?.value || item.height || item.videoHeight || item.frameHeight || item.heightPixels ||
        dims?.height || match?.[2] || rendition,16384);
    const width=integer(item.width?.value || item.width || item.videoWidth || item.frameWidth || item.widthPixels || dims?.width || match?.[1],16384);
    const tier=names.find(s=>/^(?:hd|sd)$/i.test(s))?.toUpperCase();
    const bytes=item.fileSize ?? item.file_size ?? item.filesize ?? item.sizeBytes ?? item.contentSize ??
        item.content_length ?? item.size ?? item.bytes;
    return { url:u.href,mime,height:height && height>=72?height:undefined,width,
        qualityName:tier==='HD' || tier==='SD'?tier:undefined,
        bitrate:integer(item.bitrateBps || item.avg_bitrate || item.bandwidth || item.bitRate || item['data-bitrate'],1e10),
        bytes:mime!==hls && mime!==dash ? integer(bytes?.value ?? bytes) : undefined };
}

function declared(group:Row,keys:string[],base:string,local:boolean) {
    const entries:DeclaredSource[]=[];
    let budget=160;
    function add(value:unknown,label:string,depth=0) {
        if(entries.length>=32 || !value || --budget<0 || depth>4 || nonVideo.test(label))return;
        if(Array.isArray(value)) {
            const rows=value.slice(0,48);
            // A list of clips with their own IDs is not a quality list.
            for(const field of ['videoId','video_id','mediaId','contentId']) {
                if(new Set(rows.map(row=>text(row?.[field])).filter(Boolean)).size>1)return;
            }
            for(const row of rows)add(row,label,depth+1);
            return;
        }
        if(typeof value==='object') {
            const map=value as Row;
            if(blocked(map))return;
            if(!sourceUrl(map)) {
                // A source map can be keyed first by format, then by quality.
                // Never flatten a playlist, a recommendation or a feed.
                for(const [key,row] of Object.entries(map).slice(0,32)) {
                    const k=keyName(key);
                    if(!/^(?:auto|default|original|small|medium|large|low|high|hd|sd|fhd|uhd|standard|progressive|h264|mp4|webm|hls|dash|mpd|m3u8|v?\d{2,4}p?(?:\d\d)?)$/.test(k)
                        && (depth>0 || /^(?:playlist|items?|videos?|related|recommendations?|next|previous|tracks?)$/.test(k)))continue;
                    add(row,key,depth+1);
                }
                return;
            }
        }
        const item=source(value,label,base);
        if(item && !entries.some(t=>t.url===item.url))entries.push(item);
    }
    for(const key of keys) {
        const data=group[key];
        if(!data || key.length>64)continue;
        const k=keyName(key);
        if(k==='videolist' && Array.isArray(data))continue;
        if(listKeys.has(k))add(data,key);
        else if(local && (k==='file' || k==='src') && typeof data==='string')add(group,key);
        else if(hlsKey.test(k) || dashKey.test(k))add(data,hlsKey.test(k)?'hls':'dash');
        else if(fileKeys.test(k)) {
            const name=/^(?:url|src|video|file|mp4)(\d{2,4})p?$/.exec(k)?.[1] ||
                /^(hd|sd)src$/.exec(k)?.[1] || (/^mp4/.test(k)?'mp4':k);
            // A JSON-LD VideoObject's dimensions belong to its contentUrl,
            // not to every alternate in encoding[].
            if(typeof data==='string' && k==='contenturl')add(group,name);
            else add(data,name);
        }
    }
    return entries;
}

export interface Evidence {
    src:string;
    base:string;
    manifests:string[];
    single:boolean;
    local?:boolean;
    bound?:string[];
}
// Do not turn a feed into one large list. Each catalog must match the
// selected file, a source attached to that player, or a playlist loaded
// by the only player in the frame. A local declaration on a blob player
// may itself supply the first source. Do not combine unrelated origins.
export function groups(root:Row,evidence:Evidence) {
    const pending=[{ node:root,local:!!evidence.local }];
    const blob=evidence.src.startsWith('blob:');
    const src=blob?evidence.src:webUrl(evidence.src,evidence.base)?.href;
    let remaining=4500,nestedBytes=262144,found:DeclaredSource[]=[];
    while(pending.length && --remaining>0) {
        const { node,local }=pending.pop()!;
        if(!node || typeof node!=='object' || blocked(node))continue;
        const keys=Array.isArray(node) ? [] : Object.keys(node).slice(0,512);
        const options=declared(node,keys,evidence.base,local);
        if(options.length) {
            const active=options.find(t=>t.url===src) ||
                (blob && evidence.bound?.length ? options.find(t=>evidence.bound!.includes(t.url)) :
                    (evidence.single && blob && options.find(t=>[hls,dash].includes(t.mime) && evidence.manifests.includes(t.url))));
            const selected=active || (local && blob && !evidence.bound?.length && options[0]);
            if(selected) {
                const origin=new URL(selected.url).origin,page=new URL(evidence.base).origin;
                const choices=options.filter(item=>{
                    const u=new URL(item.url);
                    return u.origin===origin || u.origin===page || evidence.single && evidence.manifests.includes(item.url);
                });
                if(choices.length>16 && !choices.slice(0,16).includes(selected))choices[15]=selected;
                if(choices.length>found.length)found=choices.slice(0,16);
                if(found.length>1)return found;
            }
        }
        if(Array.isArray(node)) {
            for(const value of node.slice(0,2500-pending.length)) {
                if(value && typeof value==='object')pending.push({ node:value,local:false });
            }
        } else for(const key of keys) {
            const value=node[key];
            if(!value || pending.length>=2500 || nonVideo.test(key))continue;
            // Hydration state can hold a second, serialized player config.
            // The surrounding video identity and scope must still match.
            if(typeof value==='string' && value.length<=nestedBytes &&
                /^(?:videoPlayerData|playerConfig|playerData|videoConfig|playerSettings)$/i.test(key)) {
                nestedBytes-=value.length;
                const config=attributeSettings(value);
                if(config && typeof config==='object')pending.push({ node:config,local });
            }
            if(typeof value!=='object')continue;
            const own=local && /^(?:player|playerConfig|video|clip|config|options|media)$/i.test(key);
            if(local && key==='playlist' && Array.isArray(value) && value.length===1)pending.push({ node:value[0],local:true });
            else pending.push({ node:value,local:own });
        }
    }
    return found;
}

// Video.js and Brightcove keep the original sources even after the video
// changes to a MediaSource URL. Take only data properties of the player
// attached to the clicked element. No player method or accessor is invoked.
function videoJs(video:HTMLVideoElement,evidence:Evidence) {
    const owner=video.closest('video-js,.video-js,[data-vjs-player]');
    if(!owner || owner.querySelectorAll('video').length!==1)return [];
    const read=(item:unknown,key:string):unknown=>item && typeof item==='object' ?
        Object.getOwnPropertyDescriptor(item,key)?.value : undefined;
    const excluded=(item:unknown)=>exclusions.some(k=>read(item,k)) || missing.some(k=>read(item,k)===false);
    let fallback:DeclaredSource[]=[];
    try {
        for(const node of [owner,video]) {
            const unwrapped=(node as Element & {wrappedJSObject?:object}).wrappedJSObject;
            const player=read(unwrapped,'player') || read(unwrapped,'player_');
            if(!player || read(player,'isDisposed_'))continue;
            const info=read(player,'mediainfo');
            if(excluded(info))return [];
            const mediaId=read(info,'id');
            const id=owner.getAttribute('data-video-id');
            if(id && typeof mediaId==='string' && mediaId!==id)continue;
            for(const group of [info,read(player,'cache_'),read(player,'options_')]) {
                if(!group || excluded(group))continue;
                const list=read(group,'sources'),count=integer(read(list,'length'),200);
                if(!Array.isArray(list) || !count)continue;
                const sources:Row[]=[];
                for(let n=0;n<Math.min(count,48);n++) {
                    const entry=read(list,String(n));
                    if(!entry || excluded(entry))continue;
                    const row:Row={};
                    for(const field of ['src','url','streaming_src','type','mimeType','height','width','avg_bitrate',
                        'size','label','quality','res','container']) {
                        const v=read(entry,field);
                        if(typeof v==='number' || typeof v==='string' && v.length<=16384)row[field]=v;
                    }
                    row.type ||= row.container;
                    row.height ||= row.res;
                    sources.push(row);
                }
                const result=groups({ sources },{ ...evidence,local:true,bound:fallback.map(s=>s.url) });
                if(result.length>1 || result.some(s=>[hls,dash].includes(s.mime)))return result;
                if(result.length && !fallback.length)fallback=result;
            }
        }
    } catch { /* Detached component. Use ordinary source declarations. */ }
    return fallback;
}

function* owners(video:HTMLVideoElement) {
    let node:Element|null=video;
    for(let i=0;node && i<5 && !node.matches('body,main,html');i++,node=node.parentElement) {
        if(node!==video && node.querySelectorAll('video').length!==1)return;
        yield node;
        if(!node.parentElement) {
            const root=node.getRootNode?.() as ShadowRoot | undefined;
            if(root?.host && root.mode==='open' && root.querySelectorAll('video').length===1)yield root.host;
        }
    }
}

// Also handle the common flat data-attribute layouts. A bare data-src
// belongs to the video itself only. On wrappers it can be a poster or ad.
function attributes(owner:Element,video:HTMLVideoElement,evidence:Evidence) {
    const sources:Row[]=[];
    for(const key of (owner.getAttributeNames?.() || []).slice(0,100)) {
        const name=key.replace(/^data-/,'');
        if(name===key && !(key==='src' && owner.shadowRoot))continue;
        if(name==='src' && owner!==video && !owner.shadowRoot)continue;
        const match=/^(?:video-|media-)?(hls|m3u8|dash|mpd|mp4|webm|src|source|file|stream|video)(?:-url|-src)?(?:[-_]?(\d{2,4}p?|hd|sd))?$/.exec(name);
        if(!match)continue;
        const raw=owner.getAttribute(key);
        if(!raw || raw.length>16384 || /^(?:\{|\[)/.test(raw.trim()))continue;
        sources.push({ src:raw,type:match[1],label:match[2] });
    }
    return sources.length?groups({ sources },{ ...evidence,local:true }):[];
}

// An article can publish a complete video in JSON-LD or Open Graph even
// when the video has only an opaque MediaSource. Never use page metadata
// for a feed, an unmatched poster, or in place of a known player source.
function article(video:HTMLVideoElement,evidence:Evidence) {
    if(!evidence.single || evidence.manifests.length || !evidence.src.startsWith('blob:'+location.origin+'/') ||
        video.querySelector?.('source[src],source[data-src]'))return;
    const address=(raw:unknown)=>typeof raw==='string' && !raw.includes('#')?webUrl(raw,evidence.base):undefined;
    const poster=address(video.poster);
    if(!poster || poster.protocol!=='https:' || poster.port ||
        /(?:^|[./_-])(?:blank|default|placeholder|transparent|logo|fallback)(?:[./_-]|$)/i.test(poster.pathname))return;
    const posterOrigin=poster.origin;
    const matches=(value:unknown)=>address(value)?.href===poster.href;
    let chosen='',ambiguous=false,remaining=2000;
    let choices:DeclaredSource[]=[];
    function consider(row:Row) {
        const value=text(row.duration);
        const m=/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(value);
        const duration=m?(+m[1] || 0)*3600+(+m[2] || 0)*60+(+m[3] || 0):Number(value);
        const events=Array.isArray(row.publication)?row.publication:[row.publication];
        if(blocked(row) || events.some(e=>e?.isLiveBroadcast) || (value && (!(duration>0 && duration<=86400) ||
            Number.isFinite(video.duration) && Math.abs(duration-video.duration)>2))) {
            ambiguous=true;
            return;
        }
        if(typeof row.contentUrl!=='string' || !row.contentUrl)return;
        const first=source(row,'contentUrl',evidence.base);
        if(!first)return;
        const origin=new URL(first.url).origin;
        if((chosen && chosen!==first.url) || (origin!==location.origin && origin!==posterOrigin &&
            !performance.getEntriesByName(first.url,'resource').length)) {
            ambiguous=true;
            return;
        }
        chosen=first.url;
        const list=groups({ contentUrl:chosen,encodingFormat:first.mime,height:first.height,width:first.width,
            fileSize:first.bytes,bitrateBps:first.bitrate,encoding:row.encoding },{ ...evidence,src:chosen });
        if(list.length>choices.length)choices=list;
    }
    function json(root:Row) {
        const stack=[root];
        while(stack.length && --remaining>0) {
            const node=stack.pop();
            if(!node || typeof node!=='object')continue;
            const type=node['@type'];
            if((Array.isArray(type)?type:[type]).some(t=>/^(?:https?:\/\/schema\.org\/)?VideoObject$/i.test(text(t)))) {
                const thumb=node.thumbnailUrl ?? node.thumbnail?.url ?? node.thumbnail?.contentUrl;
                if((Array.isArray(thumb)?thumb:[thumb]).some(matches))consider(node);
            }
            if(blocked(node))continue;
            for(const value of Object.values(node))if(value && typeof value==='object' && stack.length<remaining)stack.push(value);
        }
    }
    function result() {
        const tags=new Map<string,string[]>();
        const head=document.querySelectorAll<HTMLMetaElement>('head meta[property][content]');
        if(head.length>256)return [];
        for(const tag of head) {
            const key=(tag.getAttribute('property') || '').toLowerCase();
            if(!/^(?:og:(?:image|video)(?::(?:url|secure_url|type|width|height|duration))?|video:duration)$/.test(key))continue;
            const values=tags.get(key) || [];
            if(values.length<16 && tag.content.length<=16384)tags.set(key,[...values,tag.content]);
        }
        const urls=(key:string)=>[key,key+':url',key+':secure_url'].flatMap(k=>tags.get(k) || []);
        const images=urls('og:image').filter(s=>address(s));
        if(images.length && images.every(matches)) {
            for(const contentUrl of urls('og:video'))consider({ contentUrl,encodingFormat:tags.get('og:video:type')?.[0],
                duration:tags.get('video:duration')?.[0] || tags.get('og:video:duration')?.[0],
                width:tags.get('og:video:width')?.[0],height:tags.get('og:video:height')?.[0] });
        }
        return ambiguous || remaining<=0?[]:choices;
    }
    return { json,result };
}

export function groupedFormats(video:HTMLVideoElement,observed:string[]) {
    if(location.protocol!=='https:' || video.mediaKeys || video.srcObject ||
        video.closest('[data-ad-id],.ad-showing,.ad-interrupting,[data-advertisement]'))return [];
    const src=video.currentSrc || video.src;
    if(!src || !/^(https:|blob:)/.test(src))return [];
    const players=document.querySelectorAll('video');
    const single=players.length===1 && players[0]===video;
    const evidence:Evidence={ src,single,base:document.baseURI,manifests:observed };
    let fallback=videoJs(video,evidence);
    if(fallback.length>1)return fallback;
    if(fallback.length)evidence.bound=fallback.map(s=>s.url);
    const attrs=['data-sources','data-setup','data-player-config','data-video-sources','data-video-config',
        'data-plyr-config','data-player-options','data-jwplayer','data-video','data-metadata',
        'data-video-options','data-player-settings','data-video-settings','data-media-sources',
        'data-source','data-video-data','data-player-data','data-player','data-qualities','data-streams','data-playlist'];
    let bytes=1024*1024;
    for(const container of owners(video)) {
        for(const key of attrs) {
            const raw=container.getAttribute(key);
            if(!raw || raw.length>131072 || (bytes-=raw.length)<0)continue;
            const object=attributeSettings(raw);
            if(!object || typeof object!=='object')continue;
            const value=key==='data-playlist' && Array.isArray(object)?{ playlist:object }:
                Array.isArray(object) || /(?:sources?|qualities|streams)$/.test(key) ? { sources:object } : object;
            const found=groups(value,{ ...evidence,local:true });
            if(found.length>1)return found;
            if(found.length && !fallback.length) {
                fallback=found;
                evidence.bound=found.map(s=>s.url);
            }
        }
        const direct=attributes(container,video,evidence);
        if(direct.length>1)return direct;
        if(direct.length && !fallback.length) {
            fallback=direct;
            evidence.bound=direct.map(s=>s.url);
        }
    }
    const metadata=fallback.length?undefined:article(video,evidence);
    if(src.startsWith('blob:') && !fallback.length && !metadata && (!single || !observed.length))return [];
    bytes=5*maxBytes;
    let parses=0;
    const selector=metadata?'script[type^="application/ld+json" i]:not([src])':'script:not([src])';
    let inspected=0;
    for(const script of document.querySelectorAll(selector)) {
        if(++inspected>90)return fallback;
        const data=script.textContent;
        if(!data || data.length>maxBytes || (bytes-=data.length)<0 || !check.test(data))continue;
        const type=script.getAttribute('type') || '';
        if(metadata && !/^application\/ld\+json(?:\s*;|$)/i.test(type))continue;
        if(/^(?:application\/(?:[\w.+-]+\+)?json|text\/json)(?:\s*;|$)/i.test(type)) {
            if(++parses>14)return fallback;
            try {
                const parsed=JSON.parse(data);
                if(metadata){ metadata.json(parsed);continue; }
                const found=groups(parsed,evidence);
                if(found.length>1)return found;
            } catch { /* Ignore malformed settings. */ }
        } else {
            for(const config of inlineSettings(data)) {
                if(++parses>14)return fallback;
                const found=groups(config,evidence);
                if(found.length>1)return found;
            }
        }
    }
    return metadata?.result() || fallback;
}
