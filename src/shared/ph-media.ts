// Some CDN links put a per-request token in a path component before /hls/.
// Read the clip directory without touching the original URL or its query.
const prefix=/^\/[a-z0-9_-]{12,128}={0,2},\d{9,13}(?=\/(?:hls|videos)\/)/i;
export function phPath(url:URL) {
    if(url.protocol!=='https:' || url.port || url.username || url.password ||
        !/^(?:[\w-]+\.)+phncdn\.com$/i.test(url.hostname))return;
    return url.pathname.replace(prefix,'');
}
export function phPlaylist(raw:string) {
    if(raw.length>16384 || !/^https:\/\/(?:[\w-]+\.)+phncdn\.com\//i.test(raw))return false;
    try { return !!phPath(new URL(raw))?.startsWith('/hls/'); } catch { return false; }
}
export function phClipId(url:URL) {
    const path=phPath(url);
    return path?.match(/^\/(?:hls\/(?:(?:[a-f\d]{4,16}\/)?videos\/)?|videos\/)(?:\d{6}\/\d{2}\/)?(\d{1,20})\//i)?.[1];
}
