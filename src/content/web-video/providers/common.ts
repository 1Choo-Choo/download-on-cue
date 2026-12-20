import { domain, integer } from '../../../shared/player-data';
import type { DeclaredSource, SiteCatalog } from '../../../shared/web-video';

export type Row = Record<string,any>;
export type Selection = { id?:string; src:string; poster?:string; history?:string[] };

export const playlist='application/vnd.apple.mpegurl';
export const mp4='video/mp4';
export const maxText=2*1024*1024;
export const array=(v:unknown):Row[]=>Array.isArray(v)?v.slice(0,80).filter(x=>x && typeof x==='object'):[];
export function positive(n:unknown,limit=Number.MAX_SAFE_INTEGER) {
    if(typeof n!=='string' && typeof n!=='number')return;
    const num=Number(n);
    if(Number.isFinite(num) && num>0 && num<=limit)return num;
}

// Page routing is separate from each provider's media host allowlist.
// Never grant an unrelated page access just because it embeds a CDN file.
const mediaHosts={
    kick:['clips.kick.com'],
    wistia:['embed-ssl.wistia.com'],
    medal:['cdn.medal.tv'],
    pinterest:['pinimg.com'],
    adobe:['images-tv.adobe.com','video.tv.adobe.com'],
    commons:['upload.wikimedia.org'],
    vimeo:['vimeo.com','vimeocdn.com'],
    daily:['dailymotion.com','dmcdn.net'],
    tiktok:['tiktok.com','tiktokcdn.com','tiktokv.com','tiktokcdn-us.com','tiktokcdn-eu.com','tiktokv.us','tiktokcdn-us.net'],
    facebook:['fbcdn.net','facebook.com','fbsbx.com'],
    twitter:['video.twimg.com']
};
export type Site=keyof typeof mediaHosts;
export function provider(host:string):Site|undefined {
    if(host==='kick.com' || host==='www.kick.com')return 'kick';
    if(host==='fast.wistia.net' || host==='fast.wistia.com')return 'wistia';
    if(host==='medal.tv')return 'medal';
    if(domain(host,'pinterest.com'))return 'pinterest';
    if(host==='video.tv.adobe.com')return 'adobe';
    if(host==='commons.wikimedia.org')return 'commons';
    if(domain(host,'vimeo.com'))return 'vimeo';
    if(domain(host,'dailymotion.com'))return 'daily';
    if(domain(host,'tiktok.com'))return 'tiktok';
    if(domain(host,'facebook.com'))return 'facebook';
    if(domain(host,'x.com') || domain(host,'twitter.com'))return 'twitter';
}
export function address(raw:unknown,site:Site) {
    if(typeof raw!=='string' || raw.length>16384 || !raw.startsWith('https://') || /\p{Cc}/u.test(raw))return;
    try {
        const u=new URL(raw);
        if(u.port || u.username || u.password || !mediaHosts[site].some(base=>domain(u.hostname,base)))return;
        if(/\.(?:ts|m4s|m4a|cmfv|cmfa|json|html?|jpg|gif|png|webp)$/i.test(u.pathname) ||
            ['range','bytestart','byteend','sq'].some(k=>u.searchParams.has(k)))return;
        u.hash='';
        return u;
    } catch { return; }
}
export function add(list:DeclaredSource[],site:Site,raw:unknown,fields:Row={},mime=mp4) {
    const u=address(raw,site);
    if(!u || list.length>=16 || fields.drm || fields.encrypted || fields.is_drm || fields.is_audio ||
        fields.has_audio===false || fields.audio_only || list.some(s=>s.url===u.href))return;
    const quality=String(fields.quality || '').match(/^(\d{2,4})p?$/i)?.[1];
    const path=u.pathname.match(/(?:^|[^\d])(\d{2,5})x(\d{2,5})(?:[^\d]|$)/i);
    list.push({ url:u.href,mime: /\.m3u8$/i.test(u.pathname)?playlist:mime,
        height:integer(fields.height || path?.[2] || quality,16384),
        width:integer(fields.width || path?.[1],16384),
        bytes:integer(fields.bytes ?? fields.filesize ?? fields.file_size),
        bitrate:integer(fields.bitrate,1e10),qualityName:fields.qualityName });
}
export const blocked=():SiteCatalog=>({ blocked:true,sources:[] });
export const finish=(sources:DeclaredSource[],duration?:unknown):SiteCatalog=>({ sources,duration:positive(duration,86400) });
