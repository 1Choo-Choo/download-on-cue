import type { Playback } from '../shared/web-video';
import type { Scratch } from './files';
import { VideoError, diskLimit, limit } from './network';

export async function capture(source: Playback, signal: AbortSignal, disk: Scratch | undefined,
    update: (time: number, total: number) => void) {
    const temp = await disk?.open('playback');
    const parts: Blob[] = [];
    const budget = temp ? diskLimit : limit;
    let bytes = 0;
    signal.throwIfAborted();
    const port = browser.tabs.connect(source.tabId, { name: 'playback-' + source.key, frameId: source.frameId });
    try {
        await new Promise<void>((resolve, reject) => {
            const cancelled = () => reject(signal.reason);
            const failed = () => reject(new VideoError('Playback stopped or the player changed. Keep the video open without seeking and try again.'));
            signal.addEventListener('abort', cancelled, { once: true });
            port.onDisconnect.addListener(failed);
            let pending = Promise.resolve();
            port.onMessage.addListener(message => {
                const packet = message as { done?: boolean; ok?: boolean; chunk?: Blob; duration: number; seconds: number };
                if (packet.done) {
                    if (!packet.ok || !bytes) return failed();
                    pending.then(resolve, reject);
                    return;
                }
                const part = packet.chunk;
                if (!(part instanceof Blob) || !part.size) return failed();
                bytes += part.size;
                if (bytes > budget) return reject(new VideoError('Playback exceeds available working storage.'));
                if (temp) pending = pending.then(() => temp.writer.write(part)).catch(reject);
                else parts.push(part);
                update(packet.seconds, packet.duration);
            });
        });
    } finally { port.disconnect(); }
    if (temp) await temp.writer.close();
    const recording = temp ? await temp.file() : new Blob(parts);
    return recording.slice(0, recording.size, 'video/webm');
}
