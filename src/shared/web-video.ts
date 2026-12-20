export interface MediaTrack { url: string; bytes: number; origin?:string }
export interface TrackPair {
    sabr?: { id: string; url: string; config: string; video: object; audio: object; duration: number };
    video: MediaTrack;
    audio?: MediaTrack;
    container: 'mp4' | 'webm';
    height: number;
    width?:number;
    encoding?:string;
    bitrate?:number;
}
export interface Playback { tabId: number; frameId: number; key: string; duration: number }
export interface MediaDetails {
    qualityName?:'HD'|'SD';
    width?: number;
    height?: number;
    duration?: number;
    bytes?: number;
    bitrate?: number;
}
// A player declares only its own media URLs. Playback duration belongs to
// the whole selection, while dimensions and byte counts are per rendition.
export interface DeclaredSource extends Omit<MediaDetails,'duration'> {
    url:string;
    mime:string;
}
export interface SiteCatalog {
    sources:DeclaredSource[];
    duration?:number;
    blocked?:boolean;
    changed?:boolean;
    clipId?:string;
    isolated?:boolean;
}
export interface Playlist {
    playlist: string;
    kind: 'hls'|'dash';
    variant?: string;
    master?: { url:string; data:Blob; captured:number };
    container?: 'webm';
}
export type VideoJob = {
    thumbnail?:string;
    folder?:string;
    request?: import('./player-data').PlayerRequest;
    host?:string;
    details?: MediaDetails;
    metadata?: Record<string,MediaDetails>;
    local?: {blob:Blob;ext:string};
    pageKey?:string;
    redClip?:string;
    catalog?:boolean;
    requireVod?:boolean;
    parentLists?:string[];
    kinds?:Record<string,string>;
    title: string;
    sources: string[];
    error?: string;
    pairs?: TrackPair[];
    playback?: Playback;
    youtubeId?: string;
    playlistOrigin?:string;
};

export function webUrl(raw?: string, base?: string) {
    if (!raw || raw.length > 16384 || /\p{Cc}/u.test(raw)) return;
    try {
        const url = new URL(raw, base);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
            (base?.startsWith('https:') && url.protocol !== 'https:')) return;
        url.hash = '';
        return url;
    } catch { return; }
}

// An HTTP page may still embed a secure video. Keep page identification
// separate from the transport check for media and metadata requests.
export function mediaUrl(raw?: string,base?:string) {
    const u=webUrl(raw,base);
    if(!u)return;
    if(u.protocol==='https:')return u;
    if(['127.0.0.1','localhost','[::1]'].includes(u.hostname) && (!base || webUrl(base)?.origin===u.origin))return u;
}

// Common CDN paths without file suffixes. Only use this for a resource
// the selected frame actually requested. The response must still pass
// the HLS or DASH parser before any quality becomes available.
export function manifestRoute(url:URL) {
    if (url.protocol!=='https:' || !url.hostname.includes('.') || url.port ||
        /^(?:\d+\.){3}\d+$|\.(?:local|internal|localhost|home\.arpa)$/i.test(url.hostname) ||
        ['range','sq','bytestart','byteend'].some(k=>url.searchParams.has(k)))return;
    const path=url.pathname.toLowerCase();
    if(/\.(?:mp4|ts|m4s|webm|m4a|aac|vtt|json|html?|js|jpg|png|svg|mp3|cmfa|cmfv)$/.test(path))return;
    const azure=path.match(/\.ism[l]?\/manifest\(format=(m3u8[^)]*|mpd[^)]*)\)$/);
    if(azure)return azure[1].startsWith('mpd')?'dash':'hls';
    const selector=path.match(/\/(hls|dash)\/(?:[^/]+\/){0,5}(?:master|manifest|index|playlist|multivariant)\/?$/);
    if(selector)return selector[1]==='hls'?'hls':'dash';
    if(!/(?:^|[./_-])(?:manifest|playlist|master|index|playback|stream|multivariant)(?:\.php|\.ism|\.isml|\.ashx|\.xml)?\/?$/.test(path))return;
    const format=(url.searchParams.get('format') || url.searchParams.get('type') || '').toLowerCase();
    if(/^(?:hls|m3u8(?:-aapl)?|application\/(?:vnd\.apple\.|x-)?mpegurl)$/.test(format))return 'hls';
    if(/^(?:dash|mpd(?:-time-csf)?|application\/dash\+xml)$/.test(format))return 'dash';
}

export function isPlaylist(url: URL) {
    return /\.(m3u8|mpd)$/i.test(url.pathname);
}

export function videoName(title: string, ext: string) {
    const clean = title.replace(/[\p{Cc}\p{Cf}\\/:*?"<>|]/gu, ' ').replace(/\s+/g, ' ').trim()
        .replace(/\.(mp4|m4v|mov|webm|ogv|ogg|mkv|avi|m3u8|mpd)$/i, '');
    let name = Array.from(clean).slice(0, 55).join('').replace(/^[. ]+|[. ]+$/g, '') || 'Video';
    if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(name)) name = '_' + name;
    return name + '.' + ext;
}

export function fileExtension(url: URL) {
    return /\.(mp4|webm|m4v|mov|mkv|ogv|ogg|avi|3gp)$/i.exec(url.pathname)?.[1].toLowerCase();
}
