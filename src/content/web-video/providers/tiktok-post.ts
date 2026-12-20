import { domain, metadataText } from '../../../shared/player-data';

type Row=Record<string,any>;
type Post={id:string; path?:string};
const postPath=/^\/@[\w.-]{1,64}\/video\/(\d{5,24})\/?$/;
const profile=/^\/@[\w.-]{1,64}\/?$/;
export function postUrl(raw:string,page:URL):Post|undefined {
    try {
        const url=new URL(raw,page);
        const id=postPath.exec(url.pathname)?.[1];
        if(url.origin===page.origin && !url.username && !url.password && id)return { id,path:url.pathname };
    } catch { /* A malformed link cannot identify the selected post. */ }
}

// A feed often has several MediaSource videos, including preloaded neighbours.
// Stop at the first shared container and never borrow an adjacent post's ID.
export function tikPost(video:HTMLVideoElement,page:URL):Post|undefined {
    const ids=new Set<string>(),authors=new Set<string>(),paths=new Map<string,string>();
    let node:Element|null=video,selected=false;
    for(let level=0;node && level<14 && !node.matches('html,body,main');level++,node=node.parentElement) {
        if(node!==video && node.querySelectorAll('video').length!==1)break;
        const key=node.id?.match(/^(?:xgwrapper|xgplayer|video|item)[-_](?:\d{1,3}[-_])?(\d{15,24})(?:[-_]|$)/i)?.[1];
        if(key)ids.add(key);
        for(const attr of ['data-video-id','data-item-id','data-aweme-id']) {
            const id=node.getAttribute(attr);
            if(id && /^\d{5,24}$/.test(id))ids.add(id);
        }
        selected ||= node.matches('[role="dialog"],[data-e2e="browse-video"],[data-e2e="video-detail"],[data-e2e="video-detail-modal"],[data-e2e="browse-video-container"]');
        const anchors=node.matches('a[href]') ? [node] : [...node.querySelectorAll('a[href]')].slice(0,64);
        for(const a of anchors) {
            const raw=a.getAttribute('href') || '';
            const post=postUrl(raw,page);
            if(post?.path){ids.add(post.id);paths.set(post.id,post.path);}
            else {
                try {
                    const u=new URL(raw,page);
                    if(u.origin===page.origin && profile.test(u.pathname))authors.add(u.pathname.replace(/\/$/,''));
                } catch { /* Ignore non-URL links. */ }
            }
        }
        if(ids.size>1)return;
        if(paths.size===1 || node.matches('article,[role="article"],[data-e2e="recommend-list-item-container"],[data-e2e="search-card-video-container"]'))break;
    }
    const current=postUrl(page.href,page);
    const modal=page.searchParams.get('modal_id') || page.searchParams.get('item_id');
    if(!ids.size && modal && /^\d{5,24}$/.test(modal) &&
        (selected || document.querySelectorAll('video').length===1))ids.add(modal);
    if(ids.size===1) {
        const id=[...ids][0];
        const path=paths.get(id) || (current?.id===id ? current.path : undefined) ||
            (authors.size===1 ? [...authors][0]+'/video/'+id : undefined);
        return { id,path };
    }
    if(document.querySelectorAll('video').length===1 || selected) {
        if(current)return current;
        const id=page.pathname.match(/^\/(?:embed\/v2|player\/v1)\/(\d{5,24})/)?.[1];
        if(id)return { id };
    }
}

export function tikItems(data:Row,post:Post|undefined,poster:string) {
    const items:Row[]=[];
    const stack=[data];
    let budget=14000;
    while(stack.length && --budget>0) {
        const node=stack.pop();
        if(!node || typeof node!=='object')continue;
        const id=node.id || node.aweme_id || node.awemeId;
        if(node.video && id && typeof node.video==='object') {
            if(post ? String(id)===post.id : poster && [node.video.cover,node.video.dynamicCover,
                node.video.originCover,node.video.playAddr].includes(poster))items.push({ ...node,id });
            continue;
        }
        for(const value of Object.values(node))if(value && typeof value==='object' && stack.length<1500)stack.push(value);
    }
    return new Set(items.map(x=>String(x.id))).size===1 ? items : [];
}

export function hydration(html:string) {
    // Parse only inert JSON script contents without creating a DOM that could
    // request unrelated images, frames, ads or scripts.
    const rows=[];
    for(const match of html.matchAll(/<script\b[^>]{0,1024}\bid=["'](?:__UNIVERSAL_DATA_FOR_REHYDRATION__|SIGI_STATE|__NEXT_DATA__)["'][^>]{0,1024}>([\s\S]*?)<\/script\s*>/gi)) {
        try {rows.push(JSON.parse(match[1]));} catch { /* ignore */ }
        if(rows.length===4)break;
    }
    return rows;
}
export async function fetchPost(page:URL,post:Post) {
    if(!post.path || page.protocol!=='https:' || page.port || !domain(page.hostname,'tiktok.com') ||
        postPath.exec(post.path)?.[1]!==post.id)return [];
    const html=await metadataText(page.origin+post.path,AbortSignal.timeout(4200),true);
    return html ? hydration(html).flatMap(data=>tikItems(data,post,'')) : [];
}

// Firefox isolates the content script from page-defined DOM expandos. Inspect
// only data properties attached to this player's component and its owners.
// Copy primitive media fields into fresh objects. Never invoke page methods,
// getters, serialization hooks or follow sibling / child component links.
function own(node:unknown,key:string):unknown {
    return node && typeof node==='object' ? Object.getOwnPropertyDescriptor(node,key)?.value : undefined;
}
function primitive(node:unknown,key:string) {
    const value=own(node,key);
    return typeof value==='number' || typeof value==='boolean' ||
        (typeof value==='string' && value.length<=16384) ? value : undefined;
}
function array(node:unknown,cap:number) {
    if(!Array.isArray(node))return [];
    const length=own(node,'length');
    return typeof length==='number' ? Array.from({ length:Math.min(length,cap) },(_,n)=>own(node,String(n))) : [];
}
function snapshot(item:unknown,post?:Post) {
    const id=primitive(item,'id') || primitive(item,'awemeId') || primitive(item,'aweme_id');
    const video=own(item,'video');
    if(!video || typeof id!=='string' || !/^\d{5,24}$/.test(id) || (post && id!==post.id))return;
    const fields=(row:unknown,keys:string[])=>Object.fromEntries(keys.map(k=>[k,primitive(row,k)]));
    const list=(part:unknown)=>array(own(part,'UrlList') || own(part,'urlList') || own(part,'url_list'),8)
        .filter(url=>typeof url==='string' && url.length<=16384);
    const bitrateInfo=array(own(video,'bitrateInfo') || own(video,'bit_rate'),32).map(row=>{
        const part=own(row,'PlayAddr') || own(row,'playAddr') || own(row,'play_addr');
        const urls=list(part);
        return { ...fields(row,['Bitrate','BitRate','Width','Height','GearName','DrmType','IsBytevc2','drm','drm_type','is_bytevc2','bit_rate']),
            PlayAddr:{ ...fields(part,['Width','Height','DataSize','UrlKey','drm','height','width','data_size','url_key']),UrlList:urls } };
    });
    const direct=own(video,'playAddr') || own(video,'play_addr');
    return { id,...fields(item,['privateItem','isLive','is_private','is_live']),video:{ ...fields(video,
        ['duration','playAddr','height','width','ratio','dataSize','size','isDRM','drm','is_drm']),
        play_addr:{ ...fields(direct,['drm','is_drm','drm_type','width','height','Width','Height','DataSize','data_size','UrlKey','url_key']),url_list:list(direct) },bitrateInfo } };
}
export function componentItem(video:HTMLVideoElement,post?:Post) {
    try {
        let element:Element|null=video;
        for(let i=0;element && i<9 && !element.matches('body,main,html');i++,element=element.parentElement) {
            if(element!==video && element.querySelectorAll('video').length!==1)break;
            const wrapped=(element as Element & {wrappedJSObject?:object}).wrappedJSObject;
            if(!wrapped)continue;
            const props=(row:unknown)=>{
                for(const k of ['item','itemStruct','aweme','awemeInfo','videoData','data','videoItem','itemInfo']) {
                    const value=own(row,k);
                    const result=snapshot(value,post) || snapshot(own(value,'itemStruct'),post);
                    if(result)return result;
                }
            };
            for(const name of Object.getOwnPropertyNames(wrapped).slice(0,100)) {
                if(name.startsWith('__reactProps$')) {
                    const result=props(own(wrapped,name));
                    if(result)return result;
                }
                if(!name.startsWith('__reactFiber$'))continue;
                let fiber=own(wrapped,name);
                for(let depth=0;fiber && depth<24;depth++,fiber=own(fiber,'return')) {
                    const result=props(own(fiber,'memoizedProps'));
                    if(result)return result;
                    if(own(fiber,'key')==='feed')break;
                }
                // A parent wrapper may own the Explore tile's item data.
            }
        }
    } catch { /* Closed or recycled page compartment. */ }
}
