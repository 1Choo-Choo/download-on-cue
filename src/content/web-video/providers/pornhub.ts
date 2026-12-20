import { phClipId } from '../../../shared/ph-media';
import { catalogSources, definitions, publicPhEntry, type Definition } from './player-catalog';
import { attributeSettings, literal } from '../player-literals';
import { metadataText } from '../../../shared/player-data';

type Group={id?:string; key?:string; slot?:string; local?:boolean; rows:Definition[]};
type Target={id?:string; current?:string; key?:string; slot?:string; main:boolean};
const numeric=/^\d{1,20}$/;
const viewKey=/^[a-z0-9_-]{3,64}$/i;
const rootSelector='#player,[data-video-id],[data-video-vkey],[id^="playerDiv_"]';
const maxScript=512*1024;
const fields=['videoUrl','url','format','quality','height','label','resolution','fileSize','filesize','sizeBytes',
    'bitrateBps','isVault','encrypted','drm','isPremium','isPrivate','locked','isPreview'] as const;
const flags=new Set(['isVault','encrypted','drm','isPremium','isPrivate','locked','isPreview']);

// Read only own data properties, including when Firefox exposes a live player
// object. Do not invoke getters, iterate page arrays or serialize page objects.
function own(data:unknown,key:string) {
    if(!data || typeof data!=='object')return;
    const prop=Object.getOwnPropertyDescriptor(data,key);
    if(prop && !('value' in prop))return flags.has(key) ? true : undefined;
    return prop?.value;
}
function pick(data:unknown) {
    const row:Definition={};
    for(const key of fields) {
        const v=own(data,key);
        if(typeof v==='boolean' || typeof v==='number' || (typeof v==='string' && v.length<=16384))row[key]=v;
        else if(v && flags.has(key))row[key]=true;
    }
    return row;
}
function identifier(data:unknown,keys:string[],pattern:RegExp) {
    for(const k of keys) {
        const v=own(data,k);
        if((typeof v==='number' || typeof v==='string') && pattern.test(String(v)))return String(v);
    }
}
export function phGroup(data:unknown,slot?:string,local=false):Group|undefined {
    if(!data || typeof data!=='object' || !publicPhEntry(pick(data)))return;
    const rows:Definition[]=[];
    const lists=Array.isArray(data) ? [data] : ['mediaDefinitions','mediaDefinition','qualityItems'].map(k=>own(data,k));
    for(const value of lists) {
        const list=typeof value==='string' ? attributeSettings(value):value;
        if(!Array.isArray(list))continue;
        const length=own(list,'length');
        if(typeof length!=='number')continue;
        for(let i=0;i<Math.min(32,length) && rows.length<48;i++) {
            const item=pick(own(list,String(i)));
            if((item.videoUrl || item.url) && publicPhEntry(item))rows.push(item);
        }
    }
    if(rows.length)return { rows,slot,local,id:identifier(data,['video_id','videoId'],numeric),
        key:identifier(data,['video_key','videoKey','viewkey','viewKey'],viewKey) };
}

// The number after flashvars_ identifies a player instance, not the clip.
// Keep assignment boundaries so a neighboring player cannot donate its list.
export function phSettings(text:string,local=false):Group[] {
    if(text.length>maxScript || !/mediaDefinitions?|qualityItems/i.test(text))return [];
    const groups:Group[]=[];
    const assignment=/(?:^|[;\r\n])[ \t]*(?:(?:var|let|const)\s+|window\.)?(?:flashvars|qualityItems)_(\d{1,20})(?:\.(?:mediaDefinitions?|qualityItems))?\s*=\s*(?=[{[])/g;
    let match,attempts=0;
    while((match=assignment.exec(text)) && ++attempts<=12) {
        const result=literal(text,assignment.lastIndex);
        if(!result || !/^(?:;|$)/.test(text.slice(result.end)))continue;
        assignment.lastIndex=result.end;
        const group=phGroup(result.data,match[1],local);
        if(group)groups.push(group);
    }
    if(attempts || !local)return groups;
    const data=attributeSettings(text);
    if(data) {
        const group=phGroup(own(data,'player') ?? data,undefined,true);
        if(group)groups.push(group);
    } else {
        for(const rows of definitions(text))groups.push({ local:true,rows });
    }
    return groups;
}

function mediaId(raw:unknown,page:URL) {
    if(typeof raw!=='string' || raw.length>16384)return;
    try {return phClipId(new URL(raw,page));} catch {return;}
}
function unique(values:(string|undefined)[]) {
    const ids=new Set(values.filter((v):v is string=>!!v));
    if(ids.size===1)return [...ids][0];
}
export function phSelection(page:URL,target:Target,groups:Group[],observed:string[]) {
    const { key,slot,main }=target;
    const matching=groups.filter(g=>(!key || !g.key || key===g.key) && (!slot || !g.slot || g.slot===slot) &&
        (!target.id || !g.id || target.id===g.id));
    const owned=(g:Group)=>g.local || !!(key && key===g.key) || !!(slot && slot===g.slot);
    const ids=(g:Group)=>g.rows.map(row=>mediaId(row.videoUrl || row.url,page));
    const linked=matching.filter(owned);
    const seen=observed.map(raw=>mediaId(raw,page));
    // The page ID and CDN storage directory are separate namespaces. Only
    // let a slot/key-bound list establish a different CDN ID when all of its
    // public media paths agree. A loose script elsewhere cannot override it.
    const pinned=linked.filter(g=>(slot && slot===g.slot) || (key && key===g.key));
    const storage=unique(pinned.flatMap(ids));
    if(target.current && storage && target.current!==storage)return;
    // The player can replace its original wrapper after initialization.
    // In that case require a single observed clip also present in its list.
    const active=main ? unique(seen) : undefined;
    const corroborated=active && matching.some(group=>ids(group).includes(active) &&
        (owned(group) || (target.id && group.id===target.id) || (!slot &&
            group.rows.some(row=>observed.includes(String(row.videoUrl || row.url)))))) ? active : undefined;
    const id=target.current || storage || corroborated || target.id || unique(linked.flatMap(ids)) ||
        unique(linked.map(g=>g.id)) || active;
    if(!id)return;
    const rows:Definition[]=[];
    for(const group of matching) {
        if(group.id && group.id!==id && group.id!==target.id && !pinned.includes(group))continue;
        if(!owned(group) && group.id!==id && !ids(group).includes(id))continue;
        rows.push(...group.rows);
    }
    // Merge same-clip manifests even if the DOM lists only the active quality.
    // Prefer master playlists to the variant that happened to be playing.
    const streams=observed.filter((_,i)=>seen[i]===id);
    const masters=streams.filter(raw=>/\/(?:master|multivariant)[^/]*\.m3u8(?:[?#]|$)/i.test(raw));
    for(const url of new Set(masters.length ? masters : streams))rows.push({ videoUrl:url });
    return { id,rows };
}

function watchLink(video:HTMLVideoElement,page:URL) {
    const link=video.closest<HTMLAnchorElement>('a[href]');
    if(!link)return;
    try {
        const u=new URL(link.href);
        const key=u.searchParams.get('viewkey');
        if(u.origin===page.origin && !u.username && !u.password && u.pathname==='/view_video.php' &&
            key && viewKey.test(key) && u.searchParams.getAll('viewkey').length===1) {
            return new URL('/view_video.php?viewkey='+key,page);
        }
    } catch { /* No usable watch link. */ }
}
function playerGroups(video:HTMLVideoElement,root:Element|null,slot?:string) {
    const groups:Group[]=[];
    const names=new Set<string>();
    if(slot)for(const key of ['flashvars_','qualityItems_'])names.add(key+slot);
    let budget=2*1024*1024;
    const scripts=new Set([...(root?.querySelectorAll('script:not([src])') || []),
        ...document.querySelectorAll('script:not([src])')]);
    for(const node of [...scripts].slice(0,180)) {
        const host=node.closest(rootSelector);
        if(host && !host.contains(video))continue;
        const text=node.textContent || '';
        if(text.length>maxScript || !/flashvars_|mediaDefinition|qualityItems/.test(text))continue;
        if((budget-=text.length)<0 || groups.length>=32)break;
        const local=!!host;
        for(const group of phSettings(text,local)) {
            groups.push(group);
            if(group.slot && (local || slot===group.slot))names.add('flashvars_'+group.slot);
        }
    }
    for(const node of new Set([root,video.closest('[data-media-definitions],[data-player-config]')])) {
        for(const key of ['data-media-definitions','data-player-config']) {
            const raw=node?.getAttribute(key);
            const group=raw && phGroup(attributeSettings(raw),undefined,true);
            if(group)groups.push(group);
        }
    }
    const wrapped=(window as Window & {wrappedJSObject?:object}).wrappedJSObject;
    if(wrapped) {
        for(const name of [...names].slice(0,8)) {
            try {
                const group=phGroup(own(wrapped,name),name.split('_')[1]);
                if(group)groups.unshift(group);
            } catch { /* The live object can disappear while inspecting it. */ }
        }
    }
    return groups;
}

export async function pornhubCatalog(video:HTMLVideoElement,seen:string[]) {
    const page=new URL(location.href);
    if(page.protocol!=='https:' || page.port || !/(^|\.)pornhub\.(?:com|org)$/.test(page.hostname) ||
        video.mediaKeys || video.srcObject || video.closest('.mgp_adContainer,.mgp_adVideo,.mgp_adsWrapper,[data-ad-id],.ad-showing,.ad-interrupting,[data-advertisement]'))return [];
    const root=video.closest(rootSelector);
    const link=watchLink(video,page);
    if(video.closest('a[href]') && !link)return [];
    const owner=video.closest('[data-video-id]');
    const ownerId=owner?.getAttribute('data-video-id');
    const src=video.currentSrc || video.src;
    const slot=video.closest('[id^="playerDiv_"]')?.id.match(/^playerDiv_(\d{1,20})$/)?.[1];
    const main=!link && (!!video.closest('#player') || !!slot || document.querySelectorAll('video').length===1 ||
        (page.pathname==='/view_video.php' && video.matches('.mgp_videoElement') &&
            document.querySelectorAll('video.mgp_videoElement').length===1));
    const key=link?.searchParams.get('viewkey') || video.closest('[data-video-vkey]')?.getAttribute('data-video-vkey') ||
        (main && (page.searchParams.get('viewkey') || page.pathname.match(/^\/embed\/([\w-]+)/)?.[1]));
    const current=mediaId(src,page);
    const id=ownerId && numeric.test(ownerId) ? ownerId : undefined;
    const target={ id,current,slot,main,key:key && viewKey.test(key) ? key : undefined };
    const streams=[...new Set([src,...seen])].filter(s=>/\.(m3u8|mp4)(?:[?#]|$)/i.test(s) &&
        (s===src || /\.m3u8(?:[?#]|$)/i.test(s))).slice(0,48);
    const groups=playerGroups(video,root,slot);
    let selected=phSelection(page,target,groups,streams);
    // A linked tile often contains just a short preview. Consult only its own
    // public watch page. Never substitute the surrounding page's main player.
    if(link && target.key && (!selected || selected.rows.length<2)) {
        try {
            const html=await metadataText(link.href,AbortSignal.timeout(2400),true);
            if(html) {
                const linked:Group[]=[];
                for(const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
                    if(linked.length>=24)break;
                    linked.push(...phSettings(m[1]));
                }
                const instance=unique([...html.matchAll(/\bid=["']playerDiv_(\d{1,20})["']/g)].map(m=>m[1]));
                selected=phSelection(page,{ ...target,current:undefined,slot:instance },linked,[]) || selected;
            }
        } catch { /* A preview can still provide its own direct source. */ }
    }
    if(!selected || page.href!==location.href || !video.isConnected ||
        src!==(video.currentSrc || video.src) || ownerId!==owner?.getAttribute('data-video-id'))return [];
    const result=await catalogSources(page,selected.id,[],selected.rows);
    if(page.href!==location.href || !video.isConnected || video.mediaKeys || video.srcObject ||
        video.closest(rootSelector)!==root || owner!==video.closest('[data-video-id]') ||
        ownerId!==owner?.getAttribute('data-video-id') || link?.href!==watchLink(video,page)?.href ||
        src!==(video.currentSrc || video.src))return [];
    return result;
}
