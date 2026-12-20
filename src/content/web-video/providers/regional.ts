import { bbcHost, biliTracks, domain, intlHost, jsonValue, numericId, versionId, mainlandId, type PlayerData } from '../../../shared/player-data';

function only(values:string[]) {
    const unique=[...new Set(values)];
    return unique.length===1?unique[0]:undefined;
}
export function versions(text:string) {
    if(!text || text.length>2097152)return [];
    return [...text.matchAll(/"(?:vpid|playablePid|versionId|versionPid|version_id)"\s*:\s*"([\da-z]{8,15})"/g)]
        .slice(0,64).map(m=>m[1]).filter(s=>versionId.test(s));
}
function bbcVersion(video:HTMLVideoElement,single:boolean) {
    // Programme and article IDs are different from the playable version.
    // A local player ID takes priority over unrelated videos in an article.
    const box=video.closest('[data-media-vpid],[data-video-player-vpid],[data-vpid],[data-playable]');
    if(box && box.querySelectorAll('video').length===1){
        const ids=['data-media-vpid','data-video-player-vpid','data-vpid'].map(k=>box.getAttribute(k) || '')
            .filter(x=>versionId.test(x));
        const id=only([...ids,...versions(box.getAttribute('data-playable') || '')]);
        if(id)return id;
    }
    if(!single)return;
    const observed=performance.getEntriesByType('resource').slice(-500).flatMap(r=>{
        if(!/^https:\/\/(?:[\w-]+\.)*(?:bbc\.co\.uk|bbc\.com|bbci\.co\.uk)\/mediaselector\//.test(r.name))return [];
        const id=new URL(r.name).pathname.match(/\/vpid\/([a-z0-9]+)(?:\/|$)/)?.[1];
        return id && versionId.test(id)?[id]:[];
    });
    if(observed.length)return only(observed);
    const ids:string[]=[];
    let budget=4194304;
    for(const tag of [...document.querySelectorAll('script[type="application/json"],script#__NEXT_DATA__,[data-playable]')].slice(0,48)) {
        const text=(tag.getAttribute('data-playable') || tag.textContent || '');
        if((budget-=text.length)<0)break;
        ids.push(...versions(text));
    }
    return only(ids);
}

type Row=Record<string,any>;
// Responsive BBC News players can replace the video node with a new
// component when Firefox opens the sidebar. Only an unambiguous article
// clip can be bound to the original native click without a video element.
export function newsVersion(page:URL,state:Row) {
    if(page.protocol!=='https:' || page.port || !bbcHost(page.hostname) ||
        !/^\/news\/(?:articles|videos)\/[\da-z]+\/?$/i.test(page.pathname))return;
    const pages=state?.props?.pageProps?.page || state?.pageProps?.page;
    if(!pages || typeof pages!=='object')return;
    const slug=page.pathname.split('/')[3];
    const article=Object.entries(pages).filter(([key])=>key.includes('"'+slug+'"') || key===page.pathname);
    if(article.length!==1)return;
    const list=(article[0][1] as Row)?.contents;
    if(!Array.isArray(list))return;
    const clips=list.filter(x=>x?.type==='video');
    if(clips.length!==1)return;
    const ids=new Set<string>();
    const queue=[clips[0]];
    for(let i=0;i<queue.length && i<96;i++) {
        const row=queue[i]?.model || queue[i];
        if(!row || typeof row!=='object')continue;
        if(row.isLive || row.live || row.isPremium || row.drm || row.requiresSubscription || row.isEncrypted)return;
        if(row.format==='video' && row.subType==='clip' && Array.isArray(row.versions)) {
            for(const v of row.versions) {
                if(!v || !versionId.test(v.versionId) || !(v.duration>0) || v.drm || v.live || v.isPreview ||
                    !Array.isArray(v.types) || !v.types.includes('Editorial'))continue;
                ids.add(v.versionId);
            }
        }
        if(Array.isArray(row.blocks))queue.push(...row.blocks.slice(0,48));
    }
    return queue.length<=96 && ids.size===1 ? [...ids][0] : undefined;
}
export function articleClip(target:Element) {
    const box=target.closest('[data-component="video-block"]');
    if(!box || box.querySelector('iframe,video,[data-ad-id],[data-advertisement]') ||
        target.closest('figcaption,a,input,textarea,select,[contenteditable=true]') ||
        document.querySelectorAll('[data-component="video-block"]').length!==1)return;
    const text=document.querySelector('script#__NEXT_DATA__')?.textContent;
    if(!text || text.length>2097152)return;
    try {return newsVersion(new URL(location.href),JSON.parse(text));} catch {return;}
}

export function chineseVideo(page:URL,state:Row,play:Row|undefined,duration:number,stored?:(id:string)=>PlayerData|undefined):PlayerData {
    const id=mainlandId(page);
    if(!id)return {};
    const video=state?.videoData;
    const actual=id.startsWith('av') ? 'av'+video?.aid : video?.bvid;
    if(!video || actual!==id)return {};
    const p=Number(page.searchParams.get('p') || 1);
    if(!Number.isSafeInteger(p) || p<1 || p>10000)return {};
    const part=Array.isArray(video.pages)?video.pages[p-1]:undefined;
    if(p>1 && !part)return {};
    const cid=String(part?.cid || video.cid);
    if(!numericId.test(cid))return {};
    if(video.is_upower_exclusive || video.is_pay || video.is_stein_gate || video.is_live ||
        video.rights?.pay || Number(state.error?.code) || state.error?.message || play?.code || play?.data?.is_preview)return { blocked:true };
    const seconds=Number(part?.duration || video.duration);
    if(seconds && duration && Math.abs(seconds-duration)>3)return {};
    const request={ site:'bili' as const,id,cid };
    const saved=stored?.(id+'/'+p+'/'+cid);
    if(saved?.pairs?.length && (!saved.duration || !duration || Math.abs(saved.duration-duration)<3))return { ...saved,request };
    const data=play?.data;
    if(data && (data.cid ? String(data.cid)===cid : p===1 && (!video.cid || String(video.cid)===cid))) {
        const tracks=biliTracks(data);
        if(tracks.blocked)return tracks;
        if(tracks.pairs?.length && (!tracks.duration || !duration || Math.abs(duration-tracks.duration)<3))return { ...tracks,request };
    }
    return { request };
}

// The site removes the initial JSON nodes after hydration. Read just the
// current watch identifiers and duration from its runtime state, omitting
// account fields. Ignore getters and any values from a previous watch page.
export function watchState(win:unknown,page:URL):Row|undefined {
    const data=(obj:unknown,k:string):unknown=>obj && typeof obj==='object' ?
        Object.getOwnPropertyDescriptor(obj,k)?.value : undefined;
    const value=(obj:unknown,k:string)=>{
        const v=data(obj,k);
        return typeof v==='number' || typeof v==='string' && v.length<=80 || typeof v==='boolean'?v:undefined;
    };
    try {
        const root=data(win,'__INITIAL_STATE__'),video=data(root,'videoData');
        const p=Number(page.searchParams.get('p') || 1);
        if(!video || !Number.isInteger(p) || p<1 || p>10000)return;
        const part=data(data(video,'pages'),String(p-1));
        const pages=[];
        if(part)pages[p-1]={ cid:value(part,'cid'),duration:value(part,'duration') };
        const fields=['bvid','aid','cid','duration','is_upower_exclusive','is_pay','is_stein_gate','is_live'];
        return { error:{ code:value(data(root,'error'),'code') },videoData:{
            ...Object.fromEntries(fields.map(k=>[k,value(video,k)])),pages,rights:{ pay:value(data(video,'rights'),'pay') }
        } };
    } catch {return;}
}

// Some hydrated players expose only accessor properties. Match the current
// video ID against the actual player request and use its part ID only when
// unambiguous. Never replay an observed query or inspect account fields.
export function loadedPart(page:URL,resources:string[],duration:number,stored?:(id:string)=>PlayerData|undefined):PlayerData {
    const id=mainlandId(page);
    const part=page.searchParams.get('p') || '1';
    if(!id || !numericId.test(part) || !duration)return {};
    const matches=new Set<string>();
    for(const raw of resources) {
        if(!/^https:\/\/api\.bilibili\.com\/x\/player\/(?:wbi\/)?playurl\?/.test(raw))continue;
        const q=new URL(raw).searchParams;
        const video:string|null=id.startsWith('av')?'av'+(q.get('avid') || q.get('aid')):q.get('bvid');
        const cid=q.get('cid');
        if(id===video && cid && numericId.test(cid))matches.add(cid);
    }
    if(matches.size!==1)return {};
    const cid=[...matches][0],hit=stored?.(id+'/'+part+'/'+cid);
    if(!hit?.pairs?.length || !hit.duration || Math.abs(duration-hit.duration)>3)return {};
    return { ...hit,request:{ site:'bili',id,cid } };
}

export function regional(video:HTMLVideoElement,stored?:(id:string)=>PlayerData|undefined):PlayerData {
    const page=new URL(location.href);
    if(page.protocol!=='https:' || page.port || video.closest('[data-ad-id],.ad-showing,[data-advertisement]'))return {};
    const players=[...document.querySelectorAll('video')].filter(v=>!!(v.currentSrc || v.src));
    const single=players.length===1 && players[0]===video;
    if(bbcHost(page.hostname)) {
        if(!video.currentSrc || /\/(?:live|iplayer\/live)(?:\/|$)/.test(page.pathname))return {};
        const id=bbcVersion(video,single);
        return id ? { request:{ site:'bbc',id } } : {};
    }
    const box=video.closest('#bilibili-player,#bilibiliPlayer,#bilibili-player-wrap,.bpx-player-container,#bplayer');
    if(!single && (!box || box.querySelectorAll('video').length!==1))return {};
    if(intlHost(page.hostname)) {
        const m=page.pathname.match(/^\/(?:[a-z]{2}\/)?(?:video\/(\d+)|play\/\d+\/(\d+))(?:\/|$)/i);
        const id=m?.[1] || m?.[2];
        return id && numericId.test(id) ? { request:{ site:'bili-tv',id,episode:!!m?.[2] } } : {};
    }
    if(!domain(page.hostname,'bilibili.com'))return {};
    let state,play,budget=5*1024*1024;
    for(const script of [...document.querySelectorAll('script:not([src])')].slice(0,56)) {
        const text=script.textContent || '';
        if((budget-=text.length)<0)break;
        const re=/\bwindow\.(__INITIAL_STATE__|__playinfo__)\s*=\s*(?=\{)/g;
        for(const m of [...text.matchAll(re)].slice(0,3)) {
            const data=jsonValue(text,m.index+m[0].length);
            if(m[1]==='__INITIAL_STATE__')state=data;
            else play=data;
        }
        if(state && play)break;
    }
    const active=watchState((window as Window & {wrappedJSObject?:unknown}).wrappedJSObject,page);
    if(active && (!state || active.videoData.bvid===mainlandId(page))) {
        if(state?.videoData?.bvid!==active.videoData.bvid)play=undefined;
        state=active;
    }
    const duration=Number.isFinite(video.duration)?video.duration:0;
    const selected=chineseVideo(page,state,play,duration,stored);
    if(selected.blocked || selected.pairs || selected.request || !single)return selected;
    return loadedPart(page,performance.getEntriesByType('resource').map(r=>r.name),duration,stored);
}
