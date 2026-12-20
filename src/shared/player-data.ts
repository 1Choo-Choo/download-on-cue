import { mediaUrl, type TrackPair } from './web-video';

type Row=Record<string,any>;
export type PlayerRequest =
    | { site:'bbc'; id:string }
    | { site:'bili-tv'; id:string; episode:boolean }
    | { site:'bili'; id:string; cid:string };
export type PlayerData = { request?:PlayerRequest; pairs?:TrackPair[]; blocked?:boolean; duration?:number };

export const versionId=/^(?:[pbml][a-z\d]{7}|w[a-z\d]{7,14})$/;
export const videoId=/^(?:BV[a-zA-Z\d]{10}|av\d{1,20})$/;
export function mainlandId(page:URL) {
    const id=page.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?video\/([\w]+)(?:\/|$)/i)?.[1];
    return id && videoId.test(id)?id:undefined;
}
export const numericId=/^[1-9]\d{0,20}$/;
export function domain(host:string,base:string) {
    return host===base || host.endsWith('.'+base);
}
export const bbcHost=(host:string)=>['bbc.com','bbc.co.uk','bbci.co.uk'].some(d=>domain(host,d));
export const intlHost=(host:string)=>domain(host,'bilibili.tv') || domain(host,'biliintl.com');
export const regionalHost=(host:string)=>bbcHost(host) || intlHost(host) || domain(host,'bilibili.com');

export function integer(value:unknown,max=Number.MAX_SAFE_INTEGER) {
    if(typeof value!=='number' && typeof value!=='string')return;
    const n=Number(value);
    return Number.isSafeInteger(n) && n>0 && n<=max ? n : undefined;
}
function rows(input:unknown):Row[] {
    return Array.isArray(input)?input.slice(0,80).filter(x=>x && typeof x==='object'):[];
}
export function biliAddress(raw:string) {
    try {
        const u=new URL(raw);
        if(u.protocol!=='https:' || u.port || u.username || u.password || u.hash || !/\.(m4s|mp4|m4a)$/i.test(u.pathname) ||
            ['range','bytestart','byteend','sq'].some(k=>u.searchParams.has(k)))return;
        const host=u.hostname;
        if(['bilivideo.com','bilivideo.cn','bstarstatic.com','bilibili.com','bilibili.tv'].some(d=>domain(host,d)) ||
            /^upos-(?:bstar|hz|sz|sg|aw)[\w-]*\.akamaized\.net$/.test(host))return u.href;
    } catch { /* ignore invalid source */ }
}
function address(row:Row,kind:'audio'|'video') {
    const raw=row.baseUrl || row.base_url || row.url;
    if(typeof raw!=='string' || !raw.startsWith('https://') || raw.length>16384 || /\p{Cc}/u.test(raw))return;
    const mime=row.mimeType || row.mime_type;
    if(mime && mime!==kind+'/mp4')return;
    if(row.drm || row.is_drm || row.encrypted || row.key_id || row.contentProtection || row.need_vip || row.need_login)return;
    if(row.codecs && !(kind==='audio'?/^mp4a\b/i:/^(avc[13]|hev1|hvc1|av01)\b/i).test(row.codecs))return;
    const url=biliAddress(raw);
    if(url)return { url,bytes:integer(row.size ?? row.filesize,4*1024**3) || 0 };
}

// Use actual delivery URLs, never the quality menu, backup lists or paid tiers.
// The two contracts use different field names but both expose whole MP4 tracks.
export function biliTracks(raw:Row,international=false):PlayerData {
    if(!raw || typeof raw!=='object')return {};
    if(raw.code || raw.drm || raw.is_drm || raw.is_preview || raw.isPreview || raw.need_vip ||
        raw.need_login || raw.is_live || raw.has_paid===false)return { blocked:true };
    const data=international ? raw.playurl : raw.dash;
    if(!data || data.drm || data.is_drm || data.encrypted || data.is_preview)return {};
    const duration=international ? Number(data.duration)/1000 : Number(data.duration) || Number(raw.timelength)/1000;
    const length=duration>0 && duration<86400 ? duration : undefined;
    const matches=(row:Row)=>!international || !length || !row.duration || Math.abs(Number(row.duration)/1000-length)<2;
    const audio=rows(international?data.audio_resource:data.audio)
        .filter(matches).sort((a,b)=>Number(b.bandwidth)-Number(a.bandwidth))
        .map(r=>address(r,'audio')).find(Boolean);
    if(!audio)return {};
    const choices=new Map<string,{ score:number; pair:TrackPair }>();
    for(const entry of rows(data.video)) {
        const info=entry.stream_info;
        if(entry.drm || entry.is_drm || info?.drm || info?.need_vip || info?.need_login || info?.intact===false)continue;
        const v=international ? entry.video_resource : entry;
        if(!v || !matches(v))continue;
        const video=address(v,'video');
        const height=integer(v.height,16384);
        if(!video || !height || height<72 || video.url===audio.url)continue;
        // Expose distinct encodings, but collapse backup mirrors of the same track.
        const encoding=/^avc/i.test(v.codecs)?'H.264':/^(hev|hvc)/i.test(v.codecs)?'HEVC':
            /^av01/i.test(v.codecs)?'AV1':undefined;
        const bitrate=integer(v.bandwidth,1e9);
        const score=(encoding==='H.264'?1e10:0)+(bitrate || 0);
        const key=[height,v.width,encoding,bitrate,v.frameRate || v.frame_rate].join('/');
        if(choices.has(key) || [...choices.values()].some(c=>c.pair.video.url===video.url))continue;
        choices.set(key,{ score,pair:{ video,audio,height,width:integer(v.width,16384),encoding,bitrate,container:'mp4' } });
    }
    const pairs=[...choices.values()].sort((a,b)=>b.pair.height-a.pair.height || b.score-a.score).slice(0,16).map(x=>x.pair);
    return { pairs,duration:length };
}

// The player already supplies the selector result or the current version ID.
// Keep one HTTPS connection per manifest format, with the original query intact.
export function bbcLists(data:Row) {
    const urls=new Map<string,string>();
    if(!data || data.result || data.error || data.drm || data.live)return [];
    for(const m of rows(data.media)) {
        if(m.kind!=='video' || m.drm || m.protection || m.encrypted || m.live)continue;
        for(const c of rows(m.connection)) {
            const raw=c.href;
            if(typeof raw!=='string' || raw.length>16384 || c.drm || c.protection || c.encrypted || c.authType==='drm')continue;
            try {
                const u=new URL(raw);
                if(u.protocol!=='https:' || u.username || u.password || u.port || u.hash ||
                    !(domain(u.hostname,'bbci.co.uk') || domain(u.hostname,'bbc.co.uk') ||
                        /^(?:vod|vod2)-[\w-]+\.akamaized\.net$/.test(u.hostname)))continue;
                const kind=c.transferFormat;
                if((kind==='dash' && /\.mpd$/i.test(u.pathname)) || (kind==='hls' && /\.m3u8$/i.test(u.pathname))) {
                    if(!urls.has(kind))urls.set(kind,u.href);
                }
            } catch { /* Ignore broken mirrors. */ }
        }
    }
    return [...urls.values()];
}

// Read a single balanced JSON value from a known assignment. Never evaluate
// player code or decode a page's JavaScript expressions.
export function jsonValue(text:string,from:number) {
    if(text.length>2097152 || from<0 || !['{','['].includes(text[from]))return;
    let depth=0,quoted=false;
    for(let i=from;i<text.length;i++){
        const c=text[i];
        if(quoted && c==='\\'){i++;continue;}
        if(c==='"')quoted=!quoted;
        if(quoted)continue;
        if(c==='[' || c==='{')depth++;
        if((c===']' || c==='}') && --depth===0) {
            try {return JSON.parse(text.slice(from,i+1));} catch {return;}
        }
    }
}

export async function metadataText(url:string,signal:AbortSignal,html=false) {
    if(!mediaUrl(url))return;
    const result=await fetch(url,{ credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal });
    const type=html ? /^text\/html\b/i : /^application\/(?:[\w.+-]+\+)?json\b/i;
    const max=2*1024*1024;
    if(result.status!==200 || !result.body || Number(result.headers.get('Content-Length'))>max ||
        !type.test(result.headers.get('Content-Type') || '')) {
        await result.body?.cancel().catch(()=>{});
        return;
    }
    const reader=result.body.getReader(),decoder=new TextDecoder();
    let text='',size=0;
    try {
        for(;;) {
            const { value,done }=await reader.read();
            if(done)return text+decoder.decode();
            size+=value.length;
            if(size>max)return;
            text+=decoder.decode(value,{ stream:true });
        }
    } finally {await reader.cancel().catch(()=>{});}
}
