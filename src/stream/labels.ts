import type { MediaDetails } from '../shared/web-video';

type Header=(name:string)=>string | undefined | null;
export function responseBytes(status:number, header:Header) {
    const encoding=header('content-encoding');
    if (encoding && encoding.toLowerCase()!=='identity') return;
    const range=header('content-range');
    let size:number;
    if (status===206) {
        const match=range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
        if (!match || +match[2]<+match[1] || +match[2]>=+match[3]) return;
        size=+match[3];
    } else if (status===200 && !range) {
        const length=header('content-length');
        if (!length || !/^\d+$/.test(length)) return;
        size=Number(length);
    } else return;
    return Number.isSafeInteger(size) && size>0 ? size : undefined;
}

export function readableSize(bytes?:number) {
    if (!bytes || !Number.isFinite(bytes) || bytes<=0) return 'Size unknown';
    const units=['B','KiB','MiB','GiB','TiB'];
    let n=0;
    while(bytes>=1024 && n<units.length-1) { bytes/=1024; n++; }
    return Number(bytes.toFixed(n && bytes<100 ? 1 : 0))+' '+units[n];
}

export function resolution(raw:string) {
    const url=new URL(raw);
    const path=url.pathname;
    const pair=path.match(/(?:^|[^\d])(\d{2,5})x(\d{2,5})(?:[^\d]|$)/i);
    if (pair && +pair[1]>=72 && +pair[2]>=72 && +pair[1]<=16384 && +pair[2]<=8640) return { width:+pair[1],height:+pair[2] };
    const p=path.match(/(?:^|[^\d])(\d{2,4})p(?:\d{2,3})?(?:[^\d]|$)/i);
    if (p && +p[1]>=72 && +p[1]<=8640) return { height:+p[1] };
    for (const key of ['height','quality','res','resolution']) {
        const label=url.searchParams.get(key);
        const m=label?.match(/^(?:(\d{2,5})x)?(\d{2,4})p?$/i);
        if (m && +m[2]>=72 && +m[2]<=8640) return m[1] ? { width:+m[1],height:+m[2] } : { height:+m[2] };
    }
    return {};
}
// RedTube encodes the nominal rendition rate in the filename. Query
// parameters such as rate or burst describe delivery, not encoded bitrate.
export function redTubeBitrate(url:URL,height?:number) {
    if(url.protocol!=='https:' || !url.hostname.endsWith('.rdtcdn.com') ||
        !/^\/videos\/.*\.mp4$/i.test(url.pathname)) return;
    const match=url.pathname.split('/').at(-1)?.match(/(?:^|[_-])(\d{2,4})p[_-](\d{2,6})k(?=[_.-])/i);
    if(!match || (height && Number(match[1])!==height))return;
    const rate=Number(match[2]);
    return rate>=64 && rate<=150000 ? rate*1000 : undefined;
}

export function mediaLabel(type:string, details: MediaDetails, fallback='Quality unknown') {
    const { height:h, width:w, duration, bytes, bitrate }=details;
    const resolution=h && Number.isInteger(h) && h>=72 && h<=32768 ?
        w && w<h && w>0 && Number.isInteger(w) ? w+'×'+h : h+'p' : fallback;
    const estimate=duration && bitrate ? Math.round(duration*bitrate/8) : 0;
    const size=!bytes && estimate>0 && Number.isSafeInteger(estimate) ? '≈ '+readableSize(estimate) : readableSize(bytes);
    return [resolution,type,size].join(' · ');
}
