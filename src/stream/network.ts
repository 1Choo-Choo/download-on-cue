import { fetchPlaylistPart, fetchTrack } from '../background/web-video/playlist';
import { webUrl, mediaUrl, type MediaTrack } from '../shared/web-video';

export class VideoError extends Error { }
export class StreamDeclined extends VideoError { }
export class UnsupportedMedia extends VideoError { }
export const limit = 256 * 1024 * 1024;
export const maxParts = 4000;
export const diskLimit = 4 * 1024 ** 3;
export function resolvePath(raw: string, base: string) {
    const url = mediaUrl(raw, base);
    if (!url) throw new VideoError('The playlist contains an unsupported address.');
    return url.href;
}

export type Segment = string | { url:string; start:number; end:number };
export function reader(root: string, signal: AbortSignal, update: (bytes: number) => void,
    disk = false, origin?:string) {
    const budget = disk ? diskLimit : limit;
    const tooBig = () => new VideoError(disk ? 'This job exceeds the 4 GiB stream limit.' :
        'Firefox temporary disk storage is unavailable. The in-memory limit is 256 MiB.');
    let total = 0, requests = 0;
    return async (part:Segment, writer?:FileSystemWritableFileStream) => {
        const path=typeof part==='string'?part:part.url;
        const range=typeof part==='string'?undefined:part;
        signal.throwIfAborted();
        if (++requests > maxParts) throw new VideoError('This stream contains too many parts.');
        const url = resolvePath(path, root);
        // A playlist may never use the extension's Instagram or Threads grants.
        if (['www.instagram.com', 'www.threads.com'].includes(new URL(url).hostname)) {
            throw new VideoError('The playlist points to a site with a dedicated download command.');
        }
        const rangeHeader=range && 'bytes='+range.start+'-'+range.end;
        const response = await fetchPlaylistPart(url,root,origin,
            AbortSignal.any([signal,AbortSignal.timeout(writer?120000:45000)]),rangeHeader);
        const bounds=response.headers.get('Content-Range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
        const valid=range ? response.status===206 && bounds && +bounds[1]===range.start &&
            +bounds[2]===range.end && +bounds[3]>range.end : response.status===200;
        if (!valid || !response.body || !webUrl(response.url, root)) {
            await response.body?.cancel().catch(()=>{});
            throw new VideoError('A stream file is unavailable. Start the video again and retry.');
        }
        const expected=range ? range.end-range.start+1 : undefined;
        const stream = response.body.getReader();
        const parts: Uint8Array<ArrayBuffer>[] = [];
        let size = 0;
        try {
            for (; ;) {
                const { value, done } = await stream.read();
                if (done) break;
                total += value.byteLength;
                size += value.byteLength;
                if (total > budget) throw tooBig();
                if (expected && size>expected)throw new VideoError('Unexpected segment length.');
                if (disk && !writer && size > 64 * 1024 * 1024) throw new VideoError('One playlist segment exceeds 64 MiB.');
                if (writer)await writer.write(value);
                else parts.push(value);
                update(total);
            }
        } finally { await stream.cancel().catch(() => { }); }
        if (expected && expected!==size)throw new VideoError('A stream segment was incomplete.');
        if (!size) throw new VideoError('An empty stream file was returned.');
        return new Blob(parts);
    };
}
export type ReadPart = ReturnType<typeof reader>;

// Request byte ranges on the original file URL. Require exact contiguous
// ranges, or a complete 200 response, before passing a track to the muxer.
export async function readTrack(track: MediaTrack, signal: AbortSignal,
    writer: FileSystemWritableFileStream | undefined, update: (n: number) => void) {
    const parts: Blob[] = [];
    let offset = 0, requests = 0;
    while (offset < track.bytes) {
        if (++requests > maxParts) throw new VideoError('Too many partial responses from the media server.');
        signal.throwIfAborted();
        const end = Math.min(track.bytes - 1, offset + 4 * 1024 * 1024 - 1);
        const response = await fetchTrack(track.url,track.origin, {
            credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
            headers: { Range: 'bytes=' + offset + '-' + end },
            signal: AbortSignal.any([signal, AbortSignal.timeout(120000)])
        });
        const range = response.headers.get('Content-Range');
        const full = response.status === 200 && offset === 0 && !range;
        const match = range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
        if (!response.body || (!full && (response.status !== 206 || !match || Number(match[1]) !== offset ||
            Number(match[2]) < offset || Number(match[2]) > end || Number(match[3]) !== track.bytes))) {
            await response.body?.cancel();
            throw new VideoError('The media server declined the file or returned a different range. Try another quality.');
        }
        // The server may cap the requested chunk. Verify its actual
        // boundary, then continue at the first byte it did not send.
        const expected = full ? track.bytes : Number(match![2]) + 1;
        const stream = response.body.getReader();
        try {
            for (;;) {
                const { done, value } = await stream.read();
                if (done) break;
                offset += value.byteLength;
                if (offset > expected) throw new VideoError('Unexpected track length.');
                if (writer) await writer.write(value);
                else parts.push(new Blob([value]));
                update(value.byteLength);
            }
        } finally { await stream.cancel().catch(() => {}); }
        if (offset !== expected) throw new VideoError('An audio or video track was incomplete.');
    }
    if (writer) await writer.close();
    return new Blob(parts);
}
