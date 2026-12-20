import { SabrStream } from 'googlevideo/sabr-stream';
import { buildSabrFormat, Logger, LogLevel } from 'googlevideo/utils';
import type { FormatStream } from 'googlevideo/shared-types';
import type { TrackPair } from '../shared/web-video';
import { VideoError, StreamDeclined, diskLimit, limit } from './network';
import type { Scratch } from './files';

Logger.getInstance().setLogLevels(LogLevel.NONE);
export async function receive(pair: TrackPair, signal: AbortSignal, disk: Scratch | undefined, progress: (bytes:number)=>void) {
    const data = pair.sabr!;
    const formats = [data.video,data.audio].map(f => buildSabrFormat(f as FormatStream));
    let requests = 0, size = 0, denied = false;
    const unavailable = () => new VideoError('YouTube did not supply the selected tracks. Start the video again or try another quality.');
    const source = new SabrStream({
        videoId: data.id, formats, serverAbrStreamingUrl: data.url,
        videoPlaybackUstreamerConfig: data.config, stripDuplicateInit: true,
        clientInfo: { clientName: 1, clientVersion: new URL(data.url).searchParams.get('cver') || undefined },
        fetchFunction: async (input, options) => {
            signal.throwIfAborted();
            const url = new URL(String(input));
            if (url.protocol !== 'https:' || !url.hostname.endsWith('.googlevideo.com') ||
                url.port || url.pathname !== '/videoplayback' || url.username || url.password ||
                options?.method !== 'POST' || ++requests > 4000) throw unavailable();
            const res = await fetch(url, { method:'POST', body:options.body,
                headers:{ 'Content-Type':'application/x-protobuf','Accept':'application/vnd.yt-ump' },
                credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
                signal: AbortSignal.any([signal, options.signal || signal, AbortSignal.timeout(45000)]) });
            if (res.status===401 || res.status===403) {
                denied=true;
                abort();
            }
            if (!res.ok || !res.headers.get('Content-Type')?.startsWith('application/vnd.yt-ump')) throw unavailable();
            return res;
        }
    });
    source.on('streamProtectionStatusUpdate',s=>{ if (s.status===3) { denied=true; abort(); } });
    const abort = () => { void source.abort().catch(() => {}); };
    signal.addEventListener('abort',abort,{ once:true });
    async function consume(name:string, stream:ReadableStream<ArrayBufferView>) {
        const input = stream.getReader();
        const file = await disk?.open(name);
        const chunks:Blob[] = [];
        try {
            for (;;) {
                signal.throwIfAborted();
                const { done,value } = await input.read();
                if (done) break;
                size += value.byteLength;
                if (size > (disk ? diskLimit : limit)) throw new VideoError('The stream exceeds available temporary storage.');
                const chunk = new Uint8Array(new Uint8Array(value.buffer,value.byteOffset,value.byteLength));
                if (file) await file.writer.write(chunk);
                else chunks.push(new Blob([chunk]));
                progress(size);
            }
        } finally { input.releaseLock(); }
        if (file) await file.writer.close();
        return file ? file.file() : new Blob(chunks);
    }
    try {
        signal.throwIfAborted();
        const { videoStream,audioStream } = source.start({ isPostLiveDvr:false,videoFormat:formats[0],audioFormat:formats[1],
            maxRetries:1,stallDetectionMs:12000 });
        const parts = await Promise.all([consume('video',videoStream),consume('audio',audioStream)]);
        if (!parts.every(f=>f.size) || source.isAborted || source.isErrored) throw unavailable();
        return parts;
    } catch (e) {
        abort();
        if (denied) throw new StreamDeclined('YouTube declined the independent download. No partial file was saved.');
        if (e instanceof VideoError || e instanceof DOMException) throw e;
        throw unavailable();
    } finally { signal.removeEventListener('abort',abort); }
}
