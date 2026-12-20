import type { DeclaredSource, SiteCatalog } from '../../../shared/web-video';
import { integer, jsonValue } from '../../../shared/player-data';
import { nextSettings } from '../player-literals';
import { add, address, blocked, finish, maxText, positive, provider, type Row, type Selection } from './common';

// Kick's public clip player uses a blob, with the complete VOD playlist
// in both schema.org metadata and a Next.js state row. Do not build a
// CDN URL from the page slug or reuse another clip from the same frame.
export function kickClip(page:URL,selection:Selection & { single:boolean; duration:number },texts:string[]):SiteCatalog {
    const id=page.pathname.match(/^\/(?:[a-z]{2}\/)?[\w-]{1,64}\/clips\/(clip_[A-Z0-9]{26})\/?$/)?.[1];
    if(!id || page.protocol!=='https:' || provider(page.hostname)!=='kick' || page.port || page.username || page.password)
        return finish([]);
    const blob=selection.src.startsWith('blob:'+page.origin+'/');
    const none:SiteCatalog={ sources:[],isolated:blob };
    const poster=selection.poster;
    const posterId=poster?.match(/^https:\/\/clips\.kick\.com\/clips\/[\da-f]{2}\/(clip_[A-Z0-9]{26})\/thumbnail\.(?:webp|jpg|png)(?:[?#]|$)/)?.[1];
    if(posterId && posterId!==id || blob && !selection.single && posterId!==id)return none;
    const candidates=new Map<string,number>();
    let bytes=2*maxText,budget=6000;
    for(const text of texts.slice(0,80)) {
        if(!text || text.length>maxText || (bytes-=text.length)<0 || !text.includes(id))continue;
        const stack:Row[]=[];
        if(/^\s*[[{]/.test(text)) {
            try {stack.push(JSON.parse(text));} catch {continue;}
        } else {
            for(const model of nextSettings(text))stack.push(model);
        }
        while(stack.length) {
            if(--budget<0)return none;
            const row=stack.pop()!;
            if(!row || typeof row!=='object')continue;
            const schema=row['@type']==='VideoObject' && typeof row.url==='string' &&
                row.url.replace(/\/$/,'')===page.origin+page.pathname.replace(/\/$/,'');
            if(schema || row.id===id) {
                if(row.drm || row.is_drm || row.encrypted || row.protected || row.is_private || row.is_live ||
                    row.restricted || row.requiresSubscription || row.is_public===false ||
                    row.isAccessibleForFree===false || row.isAccessibleForFree==='false')return blocked();
                const u=address(schema?row.contentUrl:row.playback_url,'kick');
                const seconds=positive(schema?String(row.duration).match(/^PT(\d+(?:\.\d+)?)S$/)?.[1]:row.duration,3600);
                if(!u || !seconds || u.hostname!=='clips.kick.com' ||
                    u.pathname.match(/^\/clips\/[\da-f]{2}\/(clip_[A-Z0-9]{26})\/(?:playlist\.m3u8|(?:clip|video)\.mp4)$/)?.[1]!==id)continue;
                if(!blob && selection.src!==u.href)continue;
                if(Number.isFinite(selection.duration) && Math.abs(selection.duration-seconds)>2)return none;
                if(blob && !posterId && !selection.history?.includes(u.href) &&
                    (poster || !positive(selection.duration,3600)))continue;
                candidates.set(u.href,seconds);
            }
            for(const child of Object.values(row)) {
                if(child && typeof child==='object' && stack.length<budget)stack.push(child);
            }
        }
    }
    if(candidates.size!==1)return none;
    const [url,duration]=[...candidates][0];
    const sources:DeclaredSource[]=[];
    add(sources,'kick',url);
    return finish(sources,duration);
}

// Medal also renders an animated logo and recommendation videos. Only
// the main clip player has an ID derived from the canonical clip URL.
export function medalClip(page:URL,playerId:string,src:string,duration:number,texts:string[]):SiteCatalog {
    const path=page.pathname.replace(/^\/[a-z]{2}(?:-[A-Za-z]{2})?(?=\/games\/)/,'').replace(/\/$/,'');
    const id=path.match(/^\/games\/[\w-]+\/clips?\/([\w-]{6,40})$/)?.[1];
    const current=address(src,'medal');
    if(!id || page.origin!=='https://medal.tv' || playerId!==id+'-player' || !current ||
        current.hostname!=='cdn.medal.tv' || !/^\/source\/\d+\/[^/]+\.mp4$/i.test(current.pathname) ||
        !positive(duration,86400))return finish([]);
    let budget=2*maxText;
    for(const text of texts.slice(0,80)) {
        if(!text || text.length>maxText || (budget-=text.length)<0 || !text.includes(id))continue;
        const marker=/^\s*self\.__next_f\.push\(\s*(?=\[)/.exec(text);
        if(!marker)continue;
        const packet=jsonValue(text,marker[0].length);
        if(!Array.isArray(packet) || packet[0]!==1 || typeof packet[1]!=='string')continue;
        const data=packet[1];
        let count=0;
        for(const m of data.matchAll(/"clip"\s*:\s*(?=\{)/g)) {
            if(++count>12)break;
            const clip=jsonValue(data,m.index+m[0].length);
            if(clip?.contentId!==id || clip.contentShareUrl!==page.origin+path)continue;
            if(clip.privacy!==0 || clip.requireLogin || clip.policyRemoved || !clip.hasAccess || clip.drm ||
                clip.encrypted || !clip.processed || clip.state?.type!=='published' || !clip.state?.isShareable)return blocked();
            const length=positive(clip.videoLengthSeconds,86400);
            const original=address(clip.contentUrl,'medal');
            if(!length || Math.abs(length-duration)>1 || original?.origin!==current.origin ||
                original.pathname!==current.pathname)return finish([]);
            const sources:DeclaredSource[]=[];
            const height=integer(clip.sourceHeight,16384);
            // Use the exact published URLs. Never guess t/c query values
            // or include contentPreview fields and the social share route.
            for(const h of [2160,1440,1080,720,480,360,240,144]) {
                if(height && h>height)continue;
                const file=address(clip['contentUrl'+h+'p'],'medal');
                if(file?.origin===original.origin && file.pathname===original.pathname && file.searchParams.get('t')===h+'p')
                    add(sources,'medal',file.href,{ height:h });
            }
            if(!sources.length || (height && !sources.some(s=>s.height===height)))
                add(sources,'medal',original.href,{ height,width:clip.sourceWidth });
            return finish(sources,length);
        }
    }
    return finish([]);
}
