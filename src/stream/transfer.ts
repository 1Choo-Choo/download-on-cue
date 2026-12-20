import { capture } from './playback';
import { Scratch } from './files';
import { mediaUrl, videoName, type VideoJob, type TrackPair, type Playlist } from '../shared/web-video';
import { VideoError } from './network';
import { isVideoFolder } from '../shared/video-preferences';

export type DownloadOption = Playlist | TrackPair | { blob:Blob;ext:string } | { direct: string; ext: string } | null;
type Update = (status: string, ratio?: number) => void;

// Firefox's independent downloader otherwise drops the originating page.
export function directHeaders(host:string,raw:string) {
    if(!/^(?:www\.|m\.)?weibo\.(?:com|cn)$/.test(host))return;
    try {
        const u=new URL(raw);
        if(u.protocol!=='https:' || u.port || u.username || u.password ||
            !/^(?:[\w-]+\.)+(?:weibocdn\.com|sinaimg\.cn)$/.test(u.hostname))return;
        // Only the public origin, never a user profile, post path or query.
        return [{ name:'Referer',value:'https://'+host+'/' }];
    } catch {return;}
}

async function save(url: string, filename: string, signal: AbortSignal, update: Update, prompt: boolean,host='') {
    signal.throwIfAborted();
    const headers=directHeaders(host,url);
    const id = await browser.downloads.download({ url, filename,...(headers ? { headers } : {}), conflictAction:'uniquify', ...(prompt ? { saveAs:true } : {}) });
    if (!browser.downloads.search) return;
    for (;;) {
        if (signal.aborted) {
            await browser.downloads.cancel(id).catch(()=>{});
            signal.throwIfAborted();
        }
        const [item] = await browser.downloads.search({ id });
        if (item?.state === 'complete') return item.fileSize>0 ? item.fileSize : item.bytesReceived;
        if (!item || item.state === 'interrupted') throw new VideoError('The download stopped. Check Firefox Downloads.');
        update('Saving in Firefox…', item.totalBytes>0 ? item.bytesReceived/item.totalBytes : undefined);
        await new Promise(resolve=>setTimeout(resolve,450));
    }
}

export async function transfer(job: VideoJob, source: DownloadOption, signal: AbortSignal, update: Update, title:string, prompt:boolean) {
    const folder = job.folder && isVideoFolder(job.folder) ? job.folder+'/' : '';
    const destination = (ext:string)=>folder + videoName(title,ext);
    if (source && 'direct' in source) {
        if(!mediaUrl(source.direct))throw new VideoError('This download requires a secure video address.');
        return save(source.direct,destination(source.ext),signal,update,prompt,job.host);
    }
    if (source && 'blob' in source) {
        const url=URL.createObjectURL(source.blob);
        try { return await save(url,destination(source.ext),signal,update,prompt); }
        finally { URL.revokeObjectURL(url); }
    }
    const scratch = new Scratch();
    try {
        const disk = await scratch.init() ? scratch : undefined;
        signal.throwIfAborted();
        const ext = source === null ? 'webm' : source.container || 'mp4';
        let file: Blob;
        if (source === null) {
            if (!job.playback) throw new VideoError('The player closed. Reopen the video to record playback.');
            file = await capture(job.playback, signal, disk, (time, total) => {
                update('Recording playback · '+Math.floor(time)+' of '+Math.ceil(total)+' seconds', time/total);
            });
        } else {
            const { assemble } = await import('./assemble');
            let last = -Infinity;
            file = await assemble(source, signal, bytes => {
                if (signal.aborted || performance.now()-last < 400) return;
                last = performance.now();
                const total = 'playlist' in source || !source.video.bytes || (source.audio && !source.audio.bytes)
                    ? 0 : source.video.bytes+(source.audio?.bytes ?? 0);
                update('Downloading · '+(bytes/1048576).toFixed(1)+' MiB'+(job.playlistOrigin?' · You can close the video tab.':''),total ? Math.min(0.99,bytes/total):undefined);
            }, disk, job.playlistOrigin);
        }
        signal.throwIfAborted();
        update('Saving in Firefox…');
        const url = URL.createObjectURL(file);
        try { return await save(url,destination(ext),signal,update,prompt); }
        finally { URL.revokeObjectURL(url); }
    } finally { await scratch.clear(); }
}
