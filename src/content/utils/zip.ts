import dayjs from 'dayjs';
import { MediaType } from '../../constants';
import { getImgOrVideoUrl, forceDownload, saveOnce } from './fn';
import { formatFilename } from './filename';
import { storageCache } from './storage';
import { carouselItems, fetchDownload, smallerVersion, MediaError, RetryableError, missingSlide, ownerName, pageOwner } from './media';
import { zipProgress, type ZipProgress, type Control } from './status';

async function startArchive(signal: AbortSignal) {
    if (typeof browser === 'undefined') {
        const { BlobReader, BlobWriter, TextReader, ZipWriter } = await import('@zip.js/zip.js');
        const output = new BlobWriter('application/zip');
        const writer = new ZipWriter(output, { useWebWorkers: false, level: 0 });
        return {
            add: (name: string, data: Blob | string) => writer.add(name,
                typeof data === 'string' ? new TextReader(data) : new BlobReader(data), { signal }),
            close: () => writer.close(),
            dispose: () => { void output.writable.abort().catch(() => {}); }
        };
    }
    const port = browser.runtime.connect({ name: 'zip' });
    let pending: { resolve: (value: Blob | undefined) => void; reject: (reason: Error) => void } | undefined;
    let disposed = false;
    const disconnected = () => {
        pending?.reject(new Error('Archive interrupted'));
        pending = undefined;
    };
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        signal.removeEventListener('abort', dispose);
        disconnected();
        port.disconnect();
    };
    port.onDisconnect.addListener(disconnected);
    port.onMessage.addListener(reply => {
        pending?.resolve((reply as { blob?: Blob }).blob);
        pending = undefined;
    });
    signal.addEventListener('abort', dispose, { once: true });
    function send(message: object) {
        signal.throwIfAborted();
        return new Promise<Blob | undefined>((resolve, reject) => {
            pending = { resolve, reject };
            port.postMessage(message);
        });
    }
    return {
        add: (name: string, data: Blob | string) => send({ name, data }),
        close: async () => {
            const blob = await send({ finish: true });
            if (!blob?.size) throw new Error('Empty archive');
            return blob;
        },
        dispose
    };
}

interface ArchiveSource {
    key: string;
    type: MediaType;
    load: () => Promise<any>;
}

export function sizeLabel(bytes: number) {
    return bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' :
        (bytes / 1048576).toFixed(1) + ' MiB';
}

async function prepareZip(article: HTMLElement, { signal, update }: ZipProgress, source: ArchiveSource) {
    signal.throwIfAborted();
    const settings = { ...storageCache.settings };
    const type = source.type;
    // A lookup may be shared with Download. Stop waiting immediately on
    // cancellation without interrupting another action's metadata request.
    const data = await new Promise<any>((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        source.load().then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
    signal.throwIfAborted();
    if (!data) throw new MediaError('Post information unavailable. Open the post and try again.');
    const missing = missingSlide(data);
    if (missing) throw new MediaError('Slide ' + missing + ' is unavailable. No ZIP was saved.');
    const post = {
        username: ownerName(data) || pageOwner(article),
        datetime: dayjs.unix(data.taken_at),
        id: data.code || data.id || data.pk, type
    };
    const carousel = carouselItems(data);
    const slides = carousel ?? [data];
    // Write one entry at a time. Images and movies are already compressed.
    // Only the finished archive is handed to Firefox.
    const writer = await startArchive(signal);
    let reduced = false;
    let bytes = 0;
    const jpg = settings.setting_format_replace_jpeg_with_jpg;
    try {
        if (settings.setting_include_caption !== false && data.caption?.text) await writer.add('caption.txt', data.caption.text);
        for (const [idx, item] of slides.entries()) {
            signal.throwIfAborted();
            const count = (idx + 1) + ' of ' + slides.length;
            update('Preparing ZIP · ' + count + (bytes ? ' · ' + sizeLabel(bytes) + ' added' : ''));
            const url = getImgOrVideoUrl(item);
            try {
                const alternate = settings.setting_quality_fallback === true ? item.alternate || smallerVersion(item) : undefined;
                const { file: content, reduced: smaller } = await fetchDownload(url, alternate, signal);
                const kind = item.media_type === 2 || item.video_versions?.length ? 'video' : 'image';
                if (!content.type.startsWith(kind + '/')) throw new MediaError('Unexpected media type.');
                reduced ||= smaller;
                bytes += content.size;
                update('Adding to ZIP · ' + count + ' · ' + sizeLabel(bytes));
                const name = formatFilename({
                    ...post, url,
                    id: carousel ? item.pk || item.id || post.id : post.id,
                    index: carousel ? idx + 1 : undefined,
                    datetime: dayjs.unix(item.taken_at || data.taken_at),
                }, settings);
                const prefix = carousel ? String(idx + 1).padStart(2, '0') + '-' : '';
                const ext = content.type.split('/')[1];
                const filename = prefix + name + '.' + (jpg && ext === 'jpeg' ? 'jpg' : ext);
                await writer.add(filename, content);
            } catch (error) {
                if (!carousel || signal.aborted) throw error;
                const detail = error instanceof MediaError ? ' ' + error.message : '';
                const Failure = error instanceof RetryableError ? RetryableError : MediaError;
                throw new Failure('Slide ' + (idx + 1) + ' failed. No ZIP was saved.' + detail);
            }
        }
        update('Finishing ZIP… · ' + sizeLabel(bytes));
        const zip = await writer.close();
        const filename = formatFilename({ ...post, url: '' }, settings);
        signal.throwIfAborted();
        await forceDownload(URL.createObjectURL(zip), filename, 'zip');
        return reduced;
    } finally {
        writer.dispose();
    }
}

// Serialize large jobs within a tab. Don't fetch a second album while the
// first writer is still assembling its output. A queued cancel is immediate.
let tail: Promise<void> = Promise.resolve();
export function queueArchive(progress: ZipProgress, task: () => Promise<boolean>) {
    const { signal, update } = progress;
    update('Waiting to prepare ZIP…');
    signal.throwIfAborted();
    const result = tail.then(() => {
        signal.throwIfAborted();
        update('Preparing ZIP…');
        return task();
    });
    tail = result.then(() => {}, () => {});
    return new Promise<boolean>((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        result.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
}

export function handleZipDownload(article: HTMLElement, button: Control, source: ArchiveSource) {
    const key = 'zip/' + source.key;
    const progress = zipProgress(button);
    return saveOnce(key, () => queueArchive(progress, () => prepareZip(article, progress, source)),
        'Could not create the complete ZIP. Reload the post and try again.');
}
