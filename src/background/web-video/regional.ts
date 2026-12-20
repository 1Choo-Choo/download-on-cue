import { bbcHost, bbcLists, biliAddress, biliTracks, integer, domain, intlHost, metadataText, numericId, versionId, videoId,
    type PlayerRequest } from '../../shared/player-data';
import type { TrackPair, VideoJob } from '../../shared/web-video';
import { UnsupportedMedia } from '../../stream/network';
import { fileSize } from './options';

export function requestUrl(host:string,request:PlayerRequest) {
    const { id,site }=request;
    if(site==='bbc' && bbcHost(host) && versionId.test(id))
        return 'https://open.live.bbc.co.uk/mediaselector/6/select/version/2.0/mediaset/pc/vpid/'+id+'/format/json';
    if(site==='bili-tv' && intlHost(host) && numericId.test(id))
        return 'https://api.bilibili.tv/intl/gateway/web/playurl?platform=web&'+(request.episode?'ep_id':'aid')+'='+id;
    if(site==='bili' && domain(host,'bilibili.com') && videoId.test(id) && numericId.test(request.cid))
        return 'https://api.bilibili.com/x/player/playurl?'+(id.startsWith('av')?'avid='+id.slice(2):'bvid='+id)+'&cid='+request.cid+'&fnval=16';
}

// Some Bilibili players publish the complete track URL but omit byte counts.
// Only a full length can be used for range downloads. Share the audio probe.
export async function sizedTracks(pairs:TrackPair[],signal:AbortSignal,origin?:string):Promise<TrackPair[]> {
    const lengths=new Map<string,number>();
    for(const pair of pairs)for(const t of [pair.audio,pair.video]) {
        if(t && !t.bytes && !lengths.has(t.url))lengths.set(t.url,0);
    }
    const pending=[...lengths.keys()];
    async function worker() {
        while(pending.length && !signal.aborted) {
            const url=pending.shift()!;
            try {lengths.set(url,await fileSize(url,signal,origin) || 0);} catch {break;}
        }
    }
    await Promise.all([worker(),worker(),worker()]);
    return pairs.flatMap(p=>{
        if(!p.audio)return [];
        const video={ ...p.video,origin,bytes:p.video.bytes || lengths.get(p.video.url) || 0 };
        const audio={ ...p.audio,origin,bytes:p.audio.bytes || lengths.get(p.audio.url) || 0 };
        return video.bytes && audio.bytes ? [{ ...p,video,audio }]:[];
    });
}
// The progressive player can publish a larger combined MP4 than the DASH
// player. Use only the server's returned quality, never the requested tier.
export function singleFile(data:Record<string,any>,cid:string,duration?:number):TrackPair|undefined {
    if(!data || data.is_preview || data.isPreview || data.drm || data.need_login || data.need_vip || data.is_live ||
        data.encrypted || (data.cid && String(data.cid)!==cid) || !Array.isArray(data.durl) || data.durl.length!==1)return;
    const file=data.durl[0];
    const url=file && typeof file.url==='string' && biliAddress(file.url);
    const bytes=integer(file?.size,4*1024**3);
    const length=Number(file?.length || data.timelength)/1000;
    const quality=Number(data.quality);
    const height=new Map([[16,360],[32,480],[64,720],[80,1080]]).get(quality);
    if(!url || !/\.mp4$/i.test(new URL(url).pathname) || !height || !bytes || !length || !Number.isFinite(length) ||
        (duration && Math.abs(length-duration)>3) || file.drm || file.encrypted ||
        !['mp4','mp4'+height].includes(data.format))return;
    return { height,container:'mp4',video:{ url,bytes } };
}
async function progressive(job:VideoJob,url:string,signal:AbortSignal) {
    const request=job.request;
    if(request?.site!=='bili' || job.pairs?.some(p=>p.height>=1080))return;
    const choice=new URL(url);
    choice.searchParams.delete('fnval');
    choice.searchParams.set('qn','80');
    const origin='https://'+job.host;
    try {
        const text=await metadataText(choice.href,AbortSignal.any([signal,AbortSignal.timeout(3600)]));
        if(!text)return;
        const response=JSON.parse(text);
        if(response.code!==0)return;
        const file=singleFile(response.data,request.cid,job.details?.duration);
        if(!file || job.pairs?.some(p=>p.height===file.height))return;
        const size=await fileSize(file.video.url,signal,origin);
        if(size!==file.video.bytes)return;
        file.video.origin=origin;
        return file;
    } catch {signal.throwIfAborted();}
}

export async function regionalOptions(job:VideoJob,signal:AbortSignal) {
    const host=job.host || '',request=job.request;
    const budget=AbortSignal.any([signal,AbortSignal.timeout(7800)]);
    const url=request && requestUrl(host,request);
    if(request && url && !job.pairs?.length) {
        try {
            const text=await metadataText(url,AbortSignal.any([budget,AbortSignal.timeout(4300)]));
            const data=text && JSON.parse(text);
            if(data && request.site==='bbc') {
                if(data.drm || data.live)throw new UnsupportedMedia('This BBC player uses protected or live media.');
                const selected=bbcLists(data);
                if(selected.length) {
                    job.sources=selected;
                    job.kinds=Object.fromEntries(selected.map(src=>[src,/\.mpd$/i.test(new URL(src).pathname)?'dash':'hls']));
                    job.parentLists=[];
                }
            } else if(data?.code===0 && data.data && (!data.data.cid ||
                (request.site==='bili' && request.cid===String(data.data.cid)))) {
                const result=biliTracks(data.data,request.site==='bili-tv');
                if(result.blocked)throw new UnsupportedMedia('This player uses restricted media.');
                const duration=job.details?.duration;
                if(result.pairs?.length && (!duration || !result.duration || Math.abs(result.duration-duration)<3)) {
                    job.pairs=result.pairs;
                    job.details ||= {};
                    job.details.duration ||= result.duration;
                }
            }
        } catch(error) {
            if(error instanceof UnsupportedMedia)throw error;
            signal.throwIfAborted(); // An unavailable index should leave the original player sources intact.
        }
    }
    if(domain(host,'bilibili.com') || intlHost(host)) {
        const [pairs,extra]=await Promise.all([
            sizedTracks(job.pairs || [],budget,'https://'+host),
            url ? progressive(job,url,budget).catch(()=>undefined) : undefined
        ]);
        if(extra)pairs.push(extra);
        job.pairs=pairs.sort((a,b)=>b.height-a.height);
        if(job.pairs.length)job.sources=[];
    }
    signal.throwIfAborted();
}
