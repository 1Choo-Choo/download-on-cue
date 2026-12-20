import { BlobReader, TextReader, ZipWriter } from '@zip.js/zip.js';

// Each Firefox port owns one writer. Only one entry is outstanding at a
// time. Closing a tab or cancelling disconnects its port and drops the job.
export function connectArchive(port: browser.runtime.Port, threadsEnabled = () => false) {
    const sender = port.sender;
    const threads = !!sender?.url?.startsWith('https://www.threads.com/');
    if (port.name !== 'zip' || !sender?.tab || sender.tab.incognito ||
        !(sender.url?.startsWith('https://www.instagram.com/') || (threads && threadsEnabled()))) {
        port.disconnect();
        return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    // Keep immutable pieces instead of flattening the entire archive into
    // another contiguous byte buffer when the writer closes.
    const pieces: Blob[] = [];
    const output = new WritableStream<Uint8Array<ArrayBuffer>>({
        write(chunk) {
            signal.throwIfAborted();
            if (chunk.byteLength) pieces.push(new Blob([chunk]));
        }
    });
    const writer = new ZipWriter(output, { useWebWorkers: false, level: 0 });
    let closed = false;
    const abort = () => {
        controller.abort();
        pieces.length = 0;
        if (!closed) void output.abort().catch(() => {});
    };
    port.onDisconnect.addListener(abort);
    port.onMessage.addListener(async raw => {
        const message = raw as { finish: true } | { finish?: false; name: string; data: string | Blob };
        try {
            if (threads && !threadsEnabled()) throw new Error('Threads disabled');
            if (message.finish) {
                await writer.close();
                signal.throwIfAborted();
                const blob = new Blob(pieces, { type: 'application/zip' });
                pieces.length = 0;
                closed = true;
                if (!signal.aborted) port.postMessage({ blob });
            } else {
                const reader = typeof message.data === 'string' ? new TextReader(message.data) : new BlobReader(message.data);
                await writer.add(message.name, reader, { signal });
                if (!signal.aborted) port.postMessage({ added: true });
            }
        } catch {
            if (!signal.aborted) {
                abort();
                port.disconnect();
            }
        }
    });
}
