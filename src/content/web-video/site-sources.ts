import type { SiteCatalog } from '../../shared/web-video';
import { blocked, finish, maxText, mp4, provider, type Site } from './providers/common';
import { kickClip, medalClip } from './providers/clips';
import { adobeBridge, commonsOriginal, dailyMetadata, dailyObserved, inlineVimeo, vimeo, wistiaEmbed } from './providers/embeds';
import { pinterest, socialData } from './providers/social';
import { selectedTikTok } from './providers/tiktok';

// Gather only the bounded inline data needed by the selected site's parser.
// The per-script cap and whole-page budget are independent limits.
function matchingScripts(
    selector:string, limit:number, budget:number,
    accepts:(text:string, node:HTMLScriptElement)=>boolean
) {
    const texts:string[]=[];
    for(const node of document.querySelectorAll<HTMLScriptElement>(selector)) {
        const text=node.textContent;
        if(!text || text.length>maxText || !accepts(text,node))continue;
        if(texts.length>=limit || (budget-=text.length)<0)break;
        texts.push(text);
    }
    return texts;
}

function selectedId(video:HTMLVideoElement,site:Site,page:URL) {
    const match=(u:URL)=>{
        if(u.origin!==page.origin)return;
        if(site==='pinterest')return u.pathname.match(/^\/pin\/(?:[^/]{1,280}--)?(\d{5,24})\/?$/)?.[1];
        if(site==='tiktok')return u.pathname.match(/\/(?:video|embed\/v2|player\/v1)\/(\d{5,24})/)?.[1];
        if(site==='facebook')return u.pathname.match(/\/(?:reel|videos)\/(\d+)(?:\/|$)/)?.[1] ||
            u.searchParams.get('v')?.match(/^\d+$/)?.[0];
    };
    // Prefer the selected post. A feed can retain the previous post's URL.
    const card=video.closest(site==='pinterest'?'[data-test-id="pin"],[data-grid-item]':
        'article,[role="article"],[data-e2e="recommend-list-item-container"]');
    if(card) {
        if(card.querySelectorAll('video').length!==1)return;
        const ids=new Set([...card.querySelectorAll<HTMLAnchorElement>('a[href]')].slice(0,80)
            .map(a=>match(new URL(a.href))).filter(Boolean));
        if(ids.size===1)return [...ids][0];
        if(ids.size>1)return;
    }
    if(document.querySelectorAll('video').length===1)return match(page);
}

function observedSources() {
    const helpers=globalThis as { framePlaylists?:()=>{ url:string }[] };
    const playlists=helpers.framePlaylists?.().map(item=>item.url) || [];
    const history=performance.getEntriesByType('resource').slice(-300).reverse().map(e=>e.name)
        .filter(url=>url.length<=16384 && /^https:/.test(url) && /\.(?:m3u8|mp4)(?:[?#]|$)/i.test(url));
    return [...new Set([...playlists,...history])].slice(0,80);
}

export async function siteSources(video:HTMLVideoElement):Promise<SiteCatalog> {
    const page=new URL(location.href);
    const site=provider(page.hostname);
    if(!site || page.protocol!=='https:' || page.port || video.closest('[data-ad-id],.ad-showing,[data-advertisement]'))return finish([]);
    if(video.mediaKeys || video.srcObject || video.duration===Infinity)return blocked();
    if(site==='wistia') {
        const players=document.querySelectorAll('video');
        if(players.length!==1 || players[0]!==video)return finish([]);
        for(const script of [...document.querySelectorAll('script:not([src])')].slice(0,32)) {
            const result=wistiaEmbed(page,video.currentSrc || video.src,video.duration,script.textContent || '');
            if(result.sources.length || result.blocked)return result;
        }
        return finish([]);
    }
    if(site==='kick') {
        const players=document.querySelectorAll('video');
        const texts=matchingScripts('script:not([src])',80,2*maxText,(text,script)=>
            text.includes('clips.kick.com') &&
            (script.getAttribute('type')==='application/ld+json' || text.includes('playback_url')));
        return kickClip(page,{ src:video.currentSrc || video.src,poster:video.poster,duration:video.duration,
            single:players.length===1 && players[0]===video,history:observedSources() },texts);
    }
    if(site==='medal') {
        if(!video.id || document.getElementById(video.id)!==video)return finish([]);
        const texts=matchingScripts('script:not([src])',80,2*maxText,text=>text.includes('contentShareUrl'));
        const src=video.currentSrc || video.src;
        const found=medalClip(page,video.id,src,video.duration,texts);
        if(found.sources.length && video.videoHeight>0) {
            // Keep the actual player as a fallback. The server sometimes
            // returns its dimensions for every nominal quality in the list.
            found.sources=[{ url:src,mime:mp4,width:video.videoWidth,height:video.videoHeight },
                ...found.sources.filter(s=>s.url!==src)];
        }
        return found;
    }
    if(site==='commons') {
        const title=video.getAttribute('data-mwtitle');
        const anchor=document.querySelector<HTMLAnchorElement>('.fullMedia a.internal[href]');
        const file=anchor && title && commonsOriginal(page,title,anchor.href,anchor.closest('.fullMedia')?.textContent || '');
        return finish(file?[file]:[]);
    }
    if(site==='tiktok')return selectedTikTok(video,page);
    if(site==='pinterest') {
        const texts=matchingScripts(
            'script[data-relay-completed-request],script[type="application/ld+json"],script[type="application/json"]',
            100,3*maxText,text=>text.includes('.pinimg.com/videos/'));
        return pinterest(texts,{ id:selectedId(video,site,page),src:video.currentSrc || video.src,poster:video.poster });
    }
    if(site==='adobe') {
        const id=page.pathname.match(/^\/v\/(\d{1,12})(?:\/|$)/)?.[1];
        if(!id || document.querySelectorAll('video').length!==1)return finish([]);
        for(const tag of [...document.querySelectorAll('script:not([src])')].slice(0,48)) {
            const found=adobeBridge(tag.textContent || '',id,video.currentSrc || video.src,video.duration);
            if(found.sources.length || found.blocked)return found;
        }
        return finish([]);
    }
    if(site==='vimeo' || site==='daily') {
        if(document.querySelectorAll('video').length!==1)return finish([]);
        if(site==='daily') {
            const id=page.pathname.match(/\/video\/(x[a-z0-9]+)/i)?.[1] || page.searchParams.get('video');
            if(!id)return finish([]);
            const result=await dailyMetadata(id);
            return dailyObserved(result,id,observedSources());
        }
        const id=page.pathname.match(/^\/(?:video\/|event\/\d+\/videos\/|showcase\/\d+\/video\/)?(\d+)(?:\/|$)/)?.[1];
        if(!id)return finish([]);
        for(const script of [...document.querySelectorAll('script:not([src])')].slice(0,40)) {
            const data=inlineVimeo(script.textContent || '');
            if(data) {
                const result=vimeo(data,id,observedSources());
                if(result.sources.length || result.blocked)return result;
            }
        }
        return finish([]);
    }
    const history=site==='twitter'?observedSources().filter(url=>url.startsWith('https://video.twimg.com/')):[];
    return socialData(site,{ id:selectedId(video,site,page),src:video.currentSrc || video.src,poster:video.poster,history });
}
