import { webUrl, mediaUrl, type VideoJob, type MediaDetails, type TrackPair } from '../../shared/web-video';
import { type DownloadOption } from '../../stream/transfer';
import { hlsDuration, hlsVariants, rangeLayout, expandHls } from '../../stream/hls';
import { dashVariants } from '../../stream/dash';
import { mediaLabel, resolution, responseBytes, redTubeBitrate } from '../../stream/labels';
import { VideoError, UnsupportedMedia } from '../../stream/network';
import { fetchPlaylistPart, fetchTrack } from './playlist';

export interface Option {
    label:string;
    value:NonNullable<DownloadOption>;
    height?:number;
    rate?:number;
    tier?:string;
    duration?:number;
    identity?:string;
}
const allowed=(raw:string)=>{
    const url=mediaUrl(raw);
    return url && !['www.instagram.com','www.threads.com'].includes(url.hostname);
};

// Request headers first. When HEAD is unsupported or omits the length,
// ask for one byte and cancel the body even if the server ignores Range.
export async function fileSize(url:string,signal:AbortSignal,origin?:string) {
    if (!allowed(url)) return;
    const options:RequestInit={ credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
        signal:AbortSignal.any([signal,AbortSignal.timeout(3600)]) };
    const media=(res:Response)=>!/^(?:text\/|application\/(?:json|xml|x-mpegurl|vnd\.apple\.mpegurl))/i
        .test(res.headers.get('content-type') || '');
    try {
        // A Bilibili DASH track is served through byte ranges. Its HEAD
        // endpoint can be unavailable even during normal playback.
        if(!origin) {
            const head=await fetch(url,{ ...options,method:'HEAD' });
            if (![405,501].includes(head.status)) {
                if (![200,206].includes(head.status) || !media(head)) return;
                const size=responseBytes(head.status,k=>head.headers.get(k));
                if (size) return size;
            }
        }
        signal.throwIfAborted();
        const part=await fetchTrack(url,origin,{ ...options,method:'GET',headers:{ Range:'bytes=0-0' } });
        try {
            if (!media(part)) return;
            if(part.status===206 && !/^bytes 0-0\//i.test(part.headers.get('content-range')||'')) return;
            return responseBytes(part.status,k=>part.headers.get(k));
        } finally { await part.body?.cancel().catch(()=>{}); }
    } catch { signal.throwIfAborted(); }
}

async function manifest(url:string,root:string,job:VideoJob,signal:AbortSignal) {
    const error=new VideoError('The playlist is unavailable. Restart the video and right-click it again.');
    if (!allowed(url)) throw error;
    const res=await fetchPlaylistPart(url,root,job.playlistOrigin,signal);
    if (res.status!==200 || !res.body) throw error;
    const reader=res.body.getReader();
    let total=0, text='';
    const decoder=new TextDecoder();
    try {
        for (;;) {
            const { value,done }=await reader.read();
            if (done) break;
            total+=value.byteLength;
            if (total>1048576) throw new VideoError('This playlist is too large.');
            text+=decoder.decode(value,{ stream:true });
        }
        return text+decoder.decode();
    } finally { await reader.cancel().catch(()=>{}); }
}

function trackOption(pair:TrackPair,showEncoding=false):Option {
    const bytes=pair.video.bytes && (!pair.audio || pair.audio.bytes) ?
        pair.video.bytes+(pair.audio?.bytes || 0) : undefined;
    const rate=(track:object)=>Number((track as {bitrate?:number}).bitrate);
    const bitrate=pair.sabr && rate(pair.sabr.audio) && rate(pair.sabr.video) ?
        rate(pair.sabr.audio)+rate(pair.sabr.video) : undefined;
    const codec=showEncoding && pair.encoding ? ' · '+pair.encoding : '';
    const type=pair.container.toUpperCase()+codec+(pair.sabr?' · Stream':' · Direct');
    const label=mediaLabel(type,{ height:pair.height,width:pair.width,bytes,bitrate,duration:pair.sabr?.duration });
    return { label,value:pair };
}

// For an unlabelled media playlist, sample at most two same-site HEADs.
// No media body is fetched. Partial samples only supply an estimate.
async function sample(text:string,src:string,signal:AbortSignal) {
    if (/^#EXT-X-(?:BYTERANGE|MAP):/im.test(text)) return;
    const parts=[...text.matchAll(/^#EXTINF:([\d.]+)[^\n]*\n([^#\s][^\r\n]*)/gmi)];
    if(!parts.length) return;
    const indexes=parts.length===1 ? [0] : [0,Math.floor(parts.length/2)];
    const sizes=await Promise.all(indexes.map(async i=>{
        const [,length,path]=parts[i];
        const url=webUrl(path.trim(),src);
        if (!url || url.origin!==new URL(src).origin || !(Number(length)>0)) return;
        const bytes=await fileSize(url.href,signal);
        if (bytes) return { bytes,seconds:Number(length) };
    }));
    let bytes=0,seconds=0;
    for(const part of sizes) if(part) {bytes+=part.bytes; seconds+=part.seconds;}
    if (seconds>0) return { bitrate:bytes*8/seconds };
}

// A manifest can declare an exact initialization box. For an unlabeled
// alternative file, read only a bounded prefix of a known larger object.
// A full response or changed length must never supply a quality label.
async function headerBytes(url:string,start:number,length:number,signal:AbortSignal,total?:number) {
    if (length<16 || length>65536 || !allowed(url)) return;
    const end=start+length-1;
    try {
        const res=await fetch(url,{ credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
            headers:{ Range:'bytes='+start+'-'+end },signal:AbortSignal.any([signal,AbortSignal.timeout(3000)]) });
        const expected='bytes '+start+'-'+end+'/';
        const range=res.headers.get('Content-Range');
        // Some servers expose Content-Length but hide Content-Range.
        const exact=range===null ? Number(res.headers.get('Content-Length'))===length :
            total ? range===expected+total : range.startsWith(expected);
        if (res.status!==206 || !res.body || !exact ||
            !/^(?:identity)?$/i.test(res.headers.get('Content-Encoding') || '') ||
            /^(?:text\/|application\/(?:json|xml|xhtml))/i.test(res.headers.get('Content-Type') || '')) {
            await res.body?.cancel().catch(()=>{});
            return;
        }
        const data=new Uint8Array(length);
        const body=res.body.getReader();
        let pos=0;
        try {
            while (pos<data.length) {
                const { value,done }=await body.read();
                if (done || value.length>data.length-pos) return;
                data.set(value,pos);
                pos+=value.length;
            }
        } finally { await body.cancel().catch(()=>{}); }
        signal.throwIfAborted();
        return data;
    } catch { signal.throwIfAborted(); }
}

// Some MP4 encoders place the metadata after the movie. Only follow a
// top-level mdat box whose declared end leaves a small, bounded trailer.
function trailerStart(head:Uint8Array,total:number) {
    const view=new DataView(head.buffer,head.byteOffset,head.length);
    if(head.length<16 || view.getUint32(4)!==0x66747970 || !Number.isSafeInteger(total))return;
    for(let pos=0,i=0;i<32 && pos+8<=head.length;i++) {
        const length=view.getUint32(pos),kind=view.getUint32(pos+4);
        if(length<8 || kind===0x6d6f6f76)return;
        pos+=length;
        if(kind===0x6d646174 && pos>=head.length && total-pos>=16 && total-pos<=65536)return pos;
    }
}

async function dimensions(url:string,length:number,signal:AbortSignal,total?:number,withDuration=false) {
    try {
        const data=await headerBytes(url,0,length,signal,total);
        if(!data)return;
        const { initDimensions }=await import('../../stream/assemble');
        const start=total && trailerStart(data,total);
        if(total && start) {
            const tail=await headerBytes(url,start,total-start,signal,total);
            if(!tail)return;
            const view=new DataView(tail.buffer);
            if(view.getUint32(4)!==0x6d6f6f76 || view.getUint32(0)>tail.length)return;
            const ftyp=new DataView(data.buffer).getUint32(0);
            return await initDimensions(new Blob([data.slice(0,ftyp),tail]),withDuration);
        }
        return await initDimensions(new Blob([data]),withDuration);
    } catch { signal.throwIfAborted(); }
}

// Only this exact, query-free BILD delivery endpoint can redirect for a
// metadata check. Keep the original URL for the user-confirmed download.
export async function bildFile(src:string,signal:AbortSignal) {
    if(!/^https:\/\/hds\.ak\.token\.bild\.de\/[a-f0-9]{24},delivery=pmd$/.test(src))return;
    const budget=AbortSignal.any([signal,AbortSignal.timeout(4300)]);
    try {
        const res=await fetch(src,{ method:'HEAD',credentials:'omit',referrerPolicy:'no-referrer',
            redirect:'follow',signal:budget });
        const final=webUrl(res.url);
        if(!final || final.origin!=='https://bild.cdn.content-discovery.video' || !/\.mp4$/i.test(final.pathname) ||
            res.status!==200 || !/^video\/mp4\b/i.test(res.headers.get('content-type') || ''))return;
        const bytes=responseBytes(res.status,k=>res.headers.get(k));
        const label=resolution(final.href);
        const measured=!label.height && bytes && bytes>65536 ?
            await dimensions(final.href,65536,budget,bytes):undefined;
        return { bytes,...label,...measured };
    } catch { signal.throwIfAborted(); }
}

async function inspectSource(src:string, job:VideoJob, signal:AbortSignal, children:Set<string>):Promise<Option[]> {
    const u=webUrl(src);
    if(!u || !allowed(src)) return [];
    const kind=job.kinds?.[src] || (/\.mpd$/i.test(u.pathname)?'dash':'hls');
    const info=job.metadata?.[src] || {};
    const duration=job.details?.duration;
    const fallback=resolution(src);
    const single=job.sources.length===1;
    const named=u.pathname.match(/[-_./](mobile|hd|sd)\./i)?.[1].toUpperCase();
    const quality=named==='MOBILE' ? 'Mobile' : named;
    const tier=job.redClip && u.hostname==='api.redgifs.com' && (quality==='HD' || quality==='SD') ? quality : undefined;
    const related=!job.sources.includes(src);
    // A tracking pixel, an audio placeholder or a URL token such as 16p
    // must not replace the dimensions of a real player.
    const size=(v?:number)=>v && v>=72 && v<=16384 && Number.isInteger(v)?v:undefined;
    let height=size(info.height) || fallback.height || (single ? size(job.details?.height) : undefined);
    if (kind!=='hls' && kind!=='dash') {
        if(job.requireVod)return [];
        const article=/(^|\.)bild\.de$/.test(job.host || '') && kind==='mp4' ? await bildFile(src,signal) : undefined;
        const bytes=article?.bytes || info.bytes || await fileSize(src,signal);
        if(article?.height)height=article.height;
        let width=article?.width || info.width || fallback.width || (single ? job.details?.width : undefined);
        const medal=job.host==='medal.tv' && job.catalog && u.hostname==='cdn.medal.tv' && kind==='mp4';
        const tik=/(^|\.)tiktok\.com$/.test(job.host || '') && kind==='mp4';
        if(tik && !size(info.height) && !fallback.height && job.sources.slice(0,4).includes(src) &&
            (!bytes || bytes>65536) && u.protocol==='https:') {
            // Never borrow the active player's height for an alternate file.
            const meta=await dimensions(src,65536,signal,bytes);
            if(meta){height=meta.height;width=meta.width;}
        } else if(/(^|\.)sohu\.com$/.test(job.host || '') && kind==='mp4') {
            // On segmented players an observed MP4 may be only the first part.
            const meta=bytes && bytes>65536 ? await dimensions(src,65536,signal,bytes,true) : undefined;
            if(meta && meta.duration && duration && Math.abs(meta.duration-duration)>Math.max(2,duration*.03))return [];
            if(meta && meta.height<72)return [];
            if(!job.catalog && duration && !meta?.duration && !size(info.height))return [];
            if(meta){height=meta.height;width=meta.width;}
        } else if(medal && src!==job.sources[0]) {
            // t=1080p can return the same 504p bytes as t=480p. Only show
            // extra versions whose encoded dimensions we can confirm.
            if(!bytes || bytes<=65536 || !job.sources.slice(1,9).includes(src))return [];
            const measured=await dimensions(src,65536,signal,bytes);
            if(!measured || measured.height===job.details?.height && measured.width===job.details?.width)return [];
            height=measured.height;
            width=measured.width;
        } else if(!medal && !height && !single && !job.redClip && bytes && bytes>65536 && u.protocol==='https:' &&
            (kind==='mp4' || kind==='webm') && job.sources.slice(0,3).includes(src)) {
            const measured=await dimensions(src,65536,signal,bytes);
            if(measured){height=measured.height;width=measured.width;}
        }
        const type=kind.toUpperCase();
        const bitrate=info.bitrate || (kind==='mp4' ? redTubeBitrate(u,height) : undefined);
        const label=mediaLabel(type,{ duration,...info,bitrate,height,width,bytes },info.qualityName || quality);
        const identity=medal ? [width,height,bytes].join('/') : undefined;
        return [{ label,value:{ direct:src,ext:kind },height,rate:bitrate,tier:info.qualityName,identity }];
    }
    const raw=await manifest(src,src,job,signal);
    const choice=(details:MediaDetails,variant?:string,webm=false):Option=>({
        label:mediaLabel(webm ? 'DASH · WebM' : tier && details.height ? tier : kind.toUpperCase(),details,quality),
        value:{ playlist:src,kind,variant,...webm ? { container:'webm' as const } : {} }, height:details.height,rate:details.bitrate,tier,duration:details.duration
    });
    if(kind==='dash') {
        const versions=dashVariants(raw,src);
        if (job.requireVod && !versions.every(v=>v.duration && v.duration>0 &&
            (!duration || Math.abs(duration-v.duration)<=Math.max(3,duration*.05)))) {
            throw new UnsupportedMedia('No finished video was found in this DASH playlist.');
        }
        if(related && !versions.some(v=>v.file && job.sources.includes(v.file))) return [];
        for (const v of versions) if(v.file && v.file!==src) children.add(v.file);
        return versions.map(v=>choice({ ...v,duration:v.duration || duration },v.key,v.webm));
    }
    const { text,variables }=expandHls(raw,src);
    const variants=hlsVariants(text,src);
    // An observed master may belong to another player on the page. A
    // sibling list is valid only if it actually references our selection.
    if (related && !variants.some(v=>job.sources.includes(v.url))) return [];
    if (!variants.length) {
        const length=hlsDuration(text) || duration;
        if(job.requireVod && !hlsDuration(text))throw new UnsupportedMedia('No finished video was found in this playlist.');
        if(job.requireVod && duration && length && Math.abs(duration-length)>Math.max(3,duration*.05))return [];
        const layout=rangeLayout(text,src);
        const bytes=layout?.bytes;
        if (tier) {
            if (!hlsDuration(text)) throw new VideoError('This playlist is incomplete.');
            if (layout?.track) {
                const file=new URL(layout.track.url);
                const slug=file.pathname.match(/\/([a-z0-9]+)(?:[-_.](?:mobile|hd|sd|silent|\d+p))*\.(?:m4s|mp4)$/i)?.[1];
                if (file.protocol!=='https:' || !file.hostname.endsWith('.redgifs.com') ||
                    slug?.toLowerCase()!==job.redClip?.toLowerCase()) throw new VideoError('This playlist belongs to a different clip.');
            }
        }
        const measured=!height && layout?.track ? await dimensions(layout.track.url,layout.initBytes,signal) : undefined;
        const estimate=length && !bytes ? await sample(text,src,signal) : undefined;
        const details={ duration:length,height,bytes,width:info.width || fallback.width ||
            (single ? job.details?.width : undefined),...estimate,...measured };
        const item=choice(details);
        if (tier && layout?.track) {
            const address=new URL(layout.track.url);
            item.identity=measured ? [measured.width,measured.height,bytes,length].join('/') :
                [address.origin,address.pathname,bytes].join('/');
        }
        return [item];
    }
    // Some servers generate new rendition URLs every time the master
    // loads. Keep one bounded copy of this exact selection across variants.
    const data=raw.length<=65536 ? new Blob([raw]) : undefined;
    const master=data && data.size<=65536 ? { url:src,data,captured:performance.now() } : undefined;
    // A master alone is insufficient when the player looks live or several
    // players were present. Verify the end marker on each offered rendition.
    const confirmed=new Map<string,number>();
    let length=duration;
    if(job.requireVod) {
        const work=[...new Set(variants.map(v=>v.url))].slice(0,12);
        async function check() {
            while(work.length && !signal.aborted) {
                const next=work.shift()!;
                try {
                    const child=await manifest(next,src,job,signal);
                    const seconds=hlsDuration(expandHls(child,next,variables).text);
                    if(seconds && (!duration || Math.abs(duration-seconds)<=Math.max(3,duration*.05)))confirmed.set(next,seconds);
                } catch { signal.throwIfAborted(); }
            }
        }
        await Promise.all([check(),check()]);
        if(!confirmed.size)throw new UnsupportedMedia('No finished, unencrypted video playlist matched this player.');
    } else if(!length) {
        try {
            const child=await manifest(variants[0].url,src,job,signal);
            length=hlsDuration(expandHls(child,variants[0].url,variables).text);
        } catch(e) {
            if(e instanceof UnsupportedMedia) throw e;
            signal.throwIfAborted();
        }
    }
    return variants.filter(v=>!job.requireVod || confirmed.has(v.url)).map(v=>{
        children.add(v.url);
        // Some players publish one master per quality. Use its own
        // declaration if the single HLS variant omits its resolution.
        const declared=variants.length===1 ? info : {};
        const key=['hls',v.url,v.audio?src:'',v.audio || ''].join('\n');
        const item=choice({ ...v,height:v.height || declared.height,width:v.width || declared.width,
            bitrate:v.bitrate || declared.bitrate,duration:confirmed.get(v.url) || length },v.key);
        if(master && 'playlist' in item.value)item.value.master=master;
        item.identity=key;
        return item;
    });
}

export async function prepareOptions(job:VideoJob, signal:AbortSignal) {
    const pairs=job.pairs || [];
    const options=pairs.map(pair=>trackOption(pair,!!pair.encoding && pairs.some(p=>p!==pair && p.height===pair.height)));
    if(job.local) {
        const { blob,ext }=job.local;
        if (!(blob instanceof Blob) || !blob.size) throw new VideoError('The player no longer has this local video.');
        options.push({ label:mediaLabel(ext.toUpperCase(),{ ...job.details,bytes:blob.size }),value:job.local });
    }
    const seen=new Set<string>();
    const inputs=[...new Set(job.sources)].slice(0,16);
    const candidates=job.parentLists || [];
    const origins=(kind:string,ext:RegExp)=>new Set(inputs.filter(s=>job.kinds?.[s]===kind ||
        ext.test(webUrl(s)?.pathname || '')).map(s=>webUrl(s)?.origin));
    const playlists=origins('hls',/\.m3u8$/i);
    const videos=origins('mp4',/\.(?:mp4|m4v|webm)$/i);
    for(const addr of inputs)if(job.kinds?.[addr]==='webm')videos.add(webUrl(addr)?.origin);
    const parents=candidates.filter(s=>{
        const u=webUrl(s);
        if(!u || !allowed(s) || inputs.includes(s)) return false;
        const kind=job.kinds?.[s];
        if(kind==='dash' || /\.mpd$/i.test(u.pathname)) return videos.has(u.origin);
        return playlists.has(u.origin) && (kind==='hls' || /\.m3u8$/i.test(u.pathname));
    }).sort((a,b)=>Number(/master/i.test(b))-Number(/master/i.test(a))).slice(0,3);
    const captured=new Map<string,Option[]>();
    const errors:unknown[]=[];
    const budget=AbortSignal.any([signal,AbortSignal.timeout(8500)]);
    // Limit concurrent probes and check explicit masters before their children.
    const scan=async (list:string[],limit=budget)=>{
        const pending=[...list];
        async function worker() {
            while(pending.length && !limit.aborted) {
                const src=pending.shift()!;
                if(seen.has(src)) continue;
                try {
                    const items=await inspectSource(src,job,limit,seen);
                    captured.set(src,items);
                } catch(e) { if(inputs.includes(src)) errors.push(e); }
            }
        }
        await Promise.all([worker(),worker(),worker()]);
    };
    const master=(src:string)=>{
        const path=webUrl(src)?.pathname;
        if(!path)return false;
        const kind=job.kinds?.[src];
        return !!job.catalog && (kind==='hls' || kind==='dash') ||
            /(?:^|[/_.-])(?:master|multivariant)(?:[/_.?-]|$)/i.test(path) &&
            (kind==='hls' || /\.m3u8$/i.test(path));
    };
    const hasFiles=job.catalog && inputs.some(s=>job.kinds?.[s]==='mp4');
    await scan(inputs.filter(master),hasFiles ? AbortSignal.any([budget,AbortSignal.timeout(5400)]) : budget);
    // A speculative lookup cannot consume the active source's whole budget.
    if (parents.length) await scan(parents,AbortSignal.any([budget,AbortSignal.timeout(1800)]));
    // Catalogs often publish a playlist and a file per quality. Check a
    // file only if its resolution is missing from the readable playlists.
    const available=new Set([...captured.values()].flat().map(o=>o.height));
    await scan(inputs.filter(src=>{
        if(master(src))return false;
        const h=job.metadata?.[src]?.height;
        return !hasFiles || job.kinds?.[src]!=='mp4' || !h || !available.has(h);
    }));
    signal.throwIfAborted();
    const extra=[...parents,...inputs].filter(src=>!seen.has(src)).flatMap(s=>captured.get(s) || []);
    const rank=(option:Option)=>option.height || (option.tier==='HD' ? 10000 : 0);
    extra.sort((a,b)=>rank(b)-rank(a) || Number(b.tier==='HD')-Number(a.tier==='HD') || (b.rate || 0)-(a.rate || 0));
    const files=new Set<string>();
    const bbc=job.request?.site==='bbc';
    for(const item of extra) {
        // The BBC publishes mirrored HLS and DASH offerings. Prefer HLS
        // where they overlap, retaining the higher DASH-only resolutions.
        if((bbc || job.host==='store.steampowered.com') && item.height && 'playlist' in item.value && item.value.kind==='dash' &&
            extra.some(o=>o.height===item.height && 'playlist' in o.value && o.value.kind==='hls'))continue;
        if (item.identity && files.has(item.identity)) continue;
        if (item.identity) files.add(item.identity);
        options.push(item);
    }
    if (!options.length && inputs.length) {
        throw errors.find(e=>e instanceof UnsupportedMedia) || errors.find(e=>e instanceof VideoError) ||
            new VideoError('Firefox could not read the video details. Restart playback and right-click again.');
    }
    const unique=new Set<string>();
    const count=new Map<string,number>();
    for(const item of options) {
        const n=(count.get(item.label) || 0)+1;
        count.set(item.label,n);
        if(unique.has(item.label)) item.label+=' · '+n;
        unique.add(item.label);
    }
    return options;
}
