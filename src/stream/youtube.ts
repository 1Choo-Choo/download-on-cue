import { type TrackPair, webUrl } from '../shared/web-video';

interface Format {
    itag?: number;
    lastModified?: string;
    isDrc?: boolean;
    isVb?: boolean;
    url?: string;
    mimeType?: string;
    contentLength?: string;
    height?: number;
    bitrate?: number;
    approxDurationMs?: string;
    audioTrack?: { audioIsDefault?: boolean };
    drmFamilies?: unknown;
    licenseInfos?: unknown;
}
interface PlayerData {
    config?: string;
    playabilityStatus?: { status?: string };
    videoDetails?: { videoId?: string; isLive?: boolean; lengthSeconds?: string };
    streamingData?: { serverAbrStreamingUrl?: string; formats?: Format[]; adaptiveFormats?: Format[]; hlsManifestUrl?: string; dashManifestUrl?: string; licenseInfos?: unknown };
}

export function unavailable(raw: unknown) {
    const data = raw as PlayerData;
    const status = data?.playabilityStatus?.status;
    return !!(data?.videoDetails?.isLive || (status && status !== 'OK') || data?.streamingData?.licenseInfos);
}

export function matchTracks(raw: unknown, id: string, duration?: number) {
    const data = raw as PlayerData;
    const meta = data?.videoDetails;
    const stream = data?.streamingData;
    const pairs: TrackPair[] = [];
    const sources: string[] = [];
    if (!meta || !stream || meta.videoId !== id || meta.isLive || stream.licenseInfos ||
        !Number.isFinite(Number(meta.lengthSeconds)) || Number(meta.lengthSeconds) <= 0 ||
        data.playabilityStatus?.status !== 'OK' || (duration && Math.abs(Number(meta.lengthSeconds) - duration) > 3)) {
        return { pairs, sources };
    }
    const manifest = webUrl(stream.hlsManifestUrl);
    if (manifest?.protocol === 'https:' && manifest.hostname.endsWith('.googlevideo.com') &&
        /\.m3u8$/i.test(manifest.pathname)) sources.push(manifest.href);
    const dash = webUrl(stream.dashManifestUrl);
    if (dash?.protocol === 'https:' && dash.hostname.endsWith('.googlevideo.com') &&
        /\.mpd$/i.test(dash.pathname)) sources.push(dash.href);
    const combined = Array.isArray(stream.formats) ? stream.formats.slice(0, 30) : [];
    const separate = Array.isArray(stream.adaptiveFormats) ? stream.adaptiveFormats.slice(0, 160) : [];
    const tracks = [...combined, ...separate].flatMap((f, index) => {
        if (!f || typeof f.url !== 'string' || typeof f.mimeType !== 'string' ||
            f.drmFamilies || f.licenseInfos || f.audioTrack?.audioIsDefault === false) return [];
        const url = webUrl(f.url);
        if (!url || url.protocol !== 'https:' || !url.hostname.endsWith('.googlevideo.com') ||
            url.pathname !== '/videoplayback' || ['range','sq','sabr','ump','bytestart','byteend'].some(k => url.searchParams.has(k))) return [];
        const mime = f.mimeType.split(';')[0].trim();
        if (url.searchParams.has('mime') && url.searchParams.get('mime') !== mime) return [];
        const bytes = Number(f.contentLength || url.searchParams.get('clen'));
        const seconds = Number(f.approxDurationMs) / 1000 || Number(url.searchParams.get('dur'));
        if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 4 * 1024 ** 3 ||
            (seconds && Math.abs(seconds - Number(meta.lengthSeconds)) > 3)) return [];
        return [{ mime, combined: index < combined.length, height: Number(f.height), bitrate: Number(f.bitrate) || 0, seconds,
            track: { url: f.url, bytes }, avc: f.mimeType.includes('avc1') }];
    });
    for (const container of ['mp4', 'webm'] as const) {
        const audio = tracks.filter(t => t.mime === 'audio/' + container).sort((a,b) => b.bitrate - a.bitrate)[0];
        const videos = tracks.filter(v => v.mime === 'video/' + container && Number.isInteger(v.height) && v.height > 0)
            .sort((a, b) => Number(b.combined) - Number(a.combined) || Number(b.avc) - Number(a.avc) || b.bitrate - a.bitrate);
        for (const v of videos) {
            if (pairs.some(p => p.height === v.height && p.container === container)) continue;
            if (v.combined) {
                pairs.push({ height: v.height, video: v.track, container });
            } else if (audio && (!v.seconds || !audio.seconds || Math.abs(v.seconds - audio.seconds) <= 1)) {
                pairs.push({ height: v.height, video: v.track, audio: audio.track, container });
            }
        }
    }
    return { pairs: pairs.sort((a, b) => b.height - a.height), sources };
}

// Ask YouTube only for the current public video's format metadata. Use complete
// URLs exactly as issued. Do not process cipher fields or replay session data.
export async function publicTracks(id: string, signal: AbortSignal, duration?: number) {
    if (!/^[\w-]{11}$/.test(id)) throw new Error('Invalid video ID');
    const res = await fetch('https://www.youtube.com/youtubei/v1/player', {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: id, context: { client: { clientName: 'VISIONOS', clientVersion: '1.02' } } })
    });
    if (!res.ok) throw new Error('No public formats');
    return matchTracks(await res.json(), id, duration);
}

// Use only the selected player's current, unmodified media endpoint. Match
// the media identity rather than guessing a URL from the watch-page ID.
export function streamTracks(raw: unknown, id: string, duration: number | undefined, observed: string[]): TrackPair[] {
    const data = raw as PlayerData;
    const meta = data?.videoDetails;
    const stream = data?.streamingData;
    const config = data?.config;
    const address = webUrl(stream?.serverAbrStreamingUrl);
    const identity = address?.searchParams.get('id');
    const seconds = Number(meta?.lengthSeconds);
    if (unavailable(data) || meta?.videoId !== id || data.playabilityStatus?.status !== 'OK' ||
        typeof config !== 'string' || !config || config.length > 131072 || !address || !identity ||
        address.protocol !== 'https:' || !address.hostname.endsWith('.googlevideo.com') ||
        address.pathname !== '/videoplayback' || !Number.isFinite(seconds) || seconds < 1 ||
        (duration && Math.abs(seconds-duration)>3) || !Array.isArray(stream?.adaptiveFormats)) return [];
    const match = observed.map(u=>webUrl(u)).find(u=>u && u.protocol==='https:' &&
        u.hostname.endsWith('.googlevideo.com') && u.pathname==='/videoplayback' &&
        u.searchParams.get('id') === identity && u.searchParams.has('sabr'));
    if (!match) return [];
    const url = match.href;
    const formats = stream.adaptiveFormats.slice(0,160).filter(f => {
        const bytes = Number(f?.contentLength);
        // Adaptive streams may omit the final size until transfer. The
        // actual byte limit and both track durations are enforced at save.
        const sizeOk = f?.contentLength == null || (Number.isSafeInteger(bytes) && bytes>0 && bytes<=4*1024**3);
        const lengthOk = f?.approxDurationMs == null || Math.abs(Number(f.approxDurationMs)/1000-seconds)<3;
        return f && !f.drmFamilies && !f.licenseInfos && !f.isDrc && !f.isVb && f.audioTrack?.audioIsDefault !== false &&
          Number.isSafeInteger(f.itag) && typeof f.lastModified === 'string' && typeof f.mimeType === 'string' &&
          sizeOk && lengthOk;
    });
    const pairs: TrackPair[] = [];
    for (const container of ['mp4','webm'] as const) {
        const audio = formats.filter(f=>f.mimeType!.startsWith('audio/'+container)).sort((a,b)=>(b.bitrate||0)-(a.bitrate||0))[0];
        if (!audio) continue;
        const videos = formats.filter(f=>f.mimeType!.startsWith('video/'+container) && Number.isInteger(f.height) && f.height!>0)
            .sort((a,b)=>Number(b.mimeType!.includes('avc1'))-Number(a.mimeType!.includes('avc1')) || (b.bitrate||0)-(a.bitrate||0));
        for (const video of videos) {
            if (pairs.some(p=>p.height===video.height && p.container===container) ||
                (video.approxDurationMs && audio.approxDurationMs &&
                    Math.abs(Number(video.approxDurationMs)-Number(audio.approxDurationMs))>1000)) continue;
            pairs.push({ container,height:video.height!, video:{ url,bytes:Number(video.contentLength || 0) },
                audio:{ url,bytes:Number(audio.contentLength || 0) },sabr:{ url,config,id,video,audio,duration:seconds } });
        }
    }
    return pairs.sort((a,b)=>b.height-a.height);
}

export type Choices = { pairs:TrackPair[]; sources:string[] };

// Merge complete, independently validated pairs. Never take the audio from a
// different player response. Keep a file and a stream distinct at equal quality.
export function combineChoices(...groups: Choices[]): Choices {
    const unique = new Map<string,TrackPair>();
    for (const group of groups) {
        for (const pair of group.pairs) {
            const key = [pair.height, pair.container, pair.sabr ? 'stream' : 'file'].join('/');
            if (!unique.has(key)) unique.set(key,pair);
        }
    }
    const pairs = [...unique.values()].sort((a,b) =>
        Number(!!a.sabr)-Number(!!b.sabr) || b.height-a.height || a.container.localeCompare(b.container));
    return { pairs, sources:[...new Set(groups.flatMap(group=>group.sources))] };
}

// A complete GET used by the current player can carry the media URL even
// when the corresponding metadata only describes the format. Resolve it
// only if the media identity, format and byte counts agree. Leave the URL
// as Firefox observed it. A ranged query string is never removed.
function withFileAddresses(data: PlayerData, files:URL[]): PlayerData {
    const stream=data?.streamingData;
    const identity=webUrl(stream?.serverAbrStreamingUrl)?.searchParams.get('id');
    if (!stream || !identity || !files.length) return data;
    function complete(formats?:Format[]) {
        if (!Array.isArray(formats)) return [];
        return formats.slice(0,160).map(f=>{
            if (!f || f.url || !Number.isSafeInteger(f.itag) || !f.lastModified || !f.contentLength) return f;
            const match=files.find(u=>{
                const q=u.searchParams;
                return q.get('id')===identity && q.get('itag')===String(f.itag) &&
                    q.get('clen')===String(f.contentLength) && q.get('lmt')===String(f.lastModified);
            });
            return match ? { ...f,url:match.href } : f;
        });
    }
    return { ...data,streamingData:{ ...stream,formats:complete(stream.formats),adaptiveFormats:complete(stream.adaptiveFormats) } };
}

export function hasStream(responses:unknown[],id:string) {
    return responses.some(raw=>{
        const data=raw as PlayerData;
        return data?.videoDetails?.videoId===id && !!data.streamingData?.serverAbrStreamingUrl;
    });
}

export function youtubeChoices(responses:unknown[], id:string, duration:number|undefined,
    observations: {kind:string;url:string}[]):Choices {
    const endpoints=observations.filter(r=>r.kind==='sabr').map(r=>r.url);
    const files=observations.filter(r=>r.kind==='yt-file').map(r=>webUrl(r.url))
        .filter((u):u is URL=>u!==undefined);
    const groups:Choices[]=[];
    for (const raw of responses) {
        if (!raw || unavailable(raw)) continue;
        const data=withFileAddresses(raw as PlayerData,files);
        groups.push(matchTracks(data,id,duration));
        groups.push({ pairs: streamTracks(data,id,duration,endpoints), sources:[] });
    }
    return combineChoices(...groups);
}
