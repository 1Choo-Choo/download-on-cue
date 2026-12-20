import {
    BlobSource, BufferTarget, Conversion, CustomPathedSource, HLS_FORMATS, Input,
    MP4, WEBM, StreamTarget, WebMOutputFormat, Mp4OutputFormat, Output
} from 'mediabunny';
import { dashPlan } from './dash';
import { rangeLayout, expandHls, selectHls } from './hls';
import type { Playlist, TrackPair } from '../shared/web-video';
import type { Scratch } from './files';
import { diskLimit, limit, reader, readTrack, VideoError, type ReadPart } from './network';

// Read dimensions from a bounded initialization box or a partial file header.
export async function initDimensions(init:Blob,withDuration=false) {
    const input=new Input({ formats:[MP4,WEBM],source:new BlobSource(init) });
    try {
        const [video]=await input.getVideoTracks();
        if (!video) return;
        const width=await video.getDisplayWidth(), height=await video.getDisplayHeight();
        if (width>0 && height>0 && width<=32768 && height<=32768) {
            if(withDuration) return { width,height,duration:await video.getDurationFromMetadata() ?? undefined };
            return { width,height };
        }
    } finally { input.dispose(); }
}

async function playlist(file: Blob) {
    if (file.size > 1024 * 1024) throw new VideoError('This playlist is too large.');
    return file.text();
}

export { validateHls } from './hls';

function hlsInput(url: string, read: ReadPart, initial: Blob, variables:ReadonlyMap<string,string>, variant?:string) {
    const source = new CustomPathedSource(url, async ({ path, isRoot }) => {
        const file = isRoot ? initial : await read(path);
        if (isRoot || /\.m3u8(?:[?#]|$)/i.test(path) || (await file.slice(0, 32).text()).trimStart().startsWith('#EXTM3U')) {
            const text=await playlist(file);
            if (isRoot && variant) return new BlobSource(new Blob([selectHls(text,url,variant)]));
            if(!isRoot)return new BlobSource(new Blob([expandHls(text,path,variables).text]));
        }
        return new BlobSource(file);
    });
    return new Input({ formats: HLS_FORMATS, source });
}

// Spool DASH segments into the job's temporary file as they arrive.
// Large single-file BaseURLs no longer count as one in-memory HLS segment.
async function dashInput(paths:Parameters<ReadPart>[0][], read: ReadPart,name:string,disk?:Scratch) {
    const output=await disk?.open(name);
    const segments:Blob[]=[];
    for (const part of paths) {
        const blob=await read(part,output?.writer);
        if(!output)segments.push(blob);
    }
    await output?.writer.close();
    const file=output?await output.file():new Blob(segments);
    return new Input({ formats: [MP4,WEBM], source: new BlobSource(file) });
}

// Copy encoded packets without decoding, re-encoding or contacting a service.
export async function assemble(source: Playlist | TrackPair, signal: AbortSignal, progress: (bytes: number) => void,
    disk?: Scratch, origin?:string) {
    const url = 'playlist' in source ? source.playlist : source.video.url;
    const webm = source.container === 'webm';
    const read = reader(url, signal, progress, !!disk, origin);
    const inputs: Input[] = [];
    const conversions: Conversion[] = [];
    const stop = () => {
        for (const c of conversions) if (c.state === 'executing') void c.cancel().catch(() => { });
    };
    signal.addEventListener('abort', stop, { once: true });
    try {
        if ('video' in source) {
            const bytes = source.video.bytes + (source.audio?.bytes ?? 0);
            if (bytes > (disk ? diskLimit : limit)) throw new VideoError(disk ?
                'These tracks exceed 4 GiB. Select a smaller version.' :
                'Firefox temporary disk storage is unavailable. Select a version smaller than 256 MiB.');
            let loaded = 0;
            if (source.sabr) {
                const { receive } = await import('./sabr');
                for (const blob of await receive(source,signal,disk,progress)) {
                    const input = new Input({ formats:[MP4, WEBM],source:new BlobSource(blob) });
                    inputs.push(input);
                    const duration = await input.computeDuration();
                    if (!Number.isFinite(duration) || Math.abs(duration-source.sabr.duration)>3) {
                        throw new VideoError('The server returned incomplete tracks. Try another quality.');
                    }
                }
            } else for (const name of ['video', 'audio'] as const) {
                const track = source[name];
                if (!track) continue;
                const file = await disk?.open(name);
                const blob = await readTrack(track, signal, file?.writer, n => progress(loaded += n));
                inputs.push(new Input({ formats: [MP4, WEBM], source: new BlobSource(file ? await file.file() : blob) }));
            }
        } else if (source.kind === 'dash' || /\.mpd$/i.test(new URL(url).pathname)) {
            const plan = dashPlan(await playlist(await read(url)), url,source.variant);
            if(plan.webm!==webm)throw new VideoError('The stream format changed. Right-click the video again.');
            inputs.push(await dashInput(plan.video, read,'video',disk));
            if (plan.audio) inputs.push(await dashInput(plan.audio, read,'audio',disk));
        } else {
            // Reuse only a recent master from this exact command and URL.
            // Validate it again. Child playlists and media still come from
            // the server, with the original range and protection checks.
            signal.throwIfAborted();
            const cached=source.variant && source.master;
            const initial=cached && cached.url===url && cached.data.size<=65536 &&
                performance.now()>=cached.captured && performance.now()-cached.captured<90000 ?
                cached.data : await read(url);
            const { text,variables }=expandHls(await playlist(initial),url);
            const track=!source.variant && rangeLayout(text,url)?.track;
            if (track && !origin) {
                if (['www.instagram.com','www.threads.com'].includes(new URL(track.url).hostname)) {
                    throw new VideoError('Unsupported playlist address.');
                }
                if (track.bytes+initial.size>(disk ? diskLimit : limit)) throw new VideoError('The video exceeds available temporary storage.');
                let blob:Blob;
                if (track.bytes<=64*1024**2) {
                    blob=await read(track.url);
                    if (blob.size<track.bytes) throw new VideoError('The video was incomplete. Start playback and try again.');
                    blob=blob.slice(0,track.bytes);
                } else {
                    let loaded=initial.size;
                    const temp=await disk?.open('video');
                    blob=await readTrack(track,signal,temp?.writer,n=>progress(loaded+=n));
                    if(temp)blob=await temp.file();
                }
                inputs.push(new Input({ formats:[MP4],source:new BlobSource(blob) }));
            } else inputs.push(hlsInput(url, read,new Blob([text]),variables,source.variant));
        }

        if ('video' in source && !source.audio && !await inputs[0].getPrimaryAudioTrack()) {
            throw new VideoError('This file has no audio. Try another quality.');
        }
        const out = await disk?.open('result');
        const target = out ? new StreamTarget(out.writer, { chunked: true, chunkSize: 2 * 1024 * 1024 }) : new BufferTarget();
        const output = new Output({ format: webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: false }), target });
        for (const [i, input] of inputs.entries()) {
            const c = await Conversion.init({
                input, output, composable: true, tracks: 'primary', showWarnings: false,
                copy: { mode: 'forced', shiftTolerance: Infinity }, video: { discard: i === 1 }, audio: { discard: i === 0 && inputs.length > 1 }
            });
            conversions.push(c);
            if (!c.utilizedTracks.some(t => t.isVideoTrack() === (i === 0)) ||
                (inputs.length === 1 && await input.getPrimaryAudioTrack() && !c.utilizedTracks.some(t => t.isAudioTrack()))) {
                throw new VideoError('The selected tracks cannot be saved together in this format.');
            }
        }
        signal.throwIfAborted();
        await output.start();
        signal.throwIfAborted();
        await Promise.all(conversions.map(c => c.execute()));
        await output.finalize();
        signal.throwIfAborted();
        const type = webm ? 'video/webm' : 'video/mp4';
        const file = out ? await out.file() : new Blob([(target as BufferTarget).buffer!], { type });
        if (!file.size) throw new VideoError('No video data was returned.');
        return file.slice(0, file.size, type);
    } finally {
        signal.removeEventListener('abort', stop);
        stop();
        for (const input of inputs) input.dispose();
    }
}
