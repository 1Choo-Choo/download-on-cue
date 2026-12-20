// Job-local temporary files. Keep input tracks and the output on disk instead
// of materializing several large contiguous arrays of the same media.
export class Scratch {
    private root?: FileSystemDirectoryHandle;
    private folder?: FileSystemDirectoryHandle;
    private name = 'job-' + crypto.randomUUID();
    private writers = new Set<FileSystemWritableFileStream>();

    async init() {
        try {
            const disk = await navigator.storage.getDirectory();
            this.root = await disk.getDirectoryHandle('video-work', { create: true });
            this.folder = await this.root.getDirectoryHandle(this.name, { create: true });
            const marker = await this.folder.getFileHandle('active', { create: true });
            if (!marker.createWritable) return false;
            // A crashed browser can leave old working files. Clean only our
            // own expired job directories on a subsequent use.
            const entries = this.root as FileSystemDirectoryHandle & {
                entries(): AsyncIterable<[string, FileSystemFileHandle | FileSystemDirectoryHandle]>;
            };
            for await (const [name, item] of entries.entries()) {
                if (!/^job-[\da-f-]{36}$/.test(name) || name === this.name || item.kind !== 'directory') continue;
                try {
                    const stamp = await (await item.getFileHandle('active')).getFile();
                    if (Date.now() - stamp.lastModified > 86400000) await this.root.removeEntry(name, { recursive: true });
                } catch { /* A concurrent job may already have removed it. */ }
            }
            return true;
        } catch { return false; }
    }

    async open(name: string) {
        const handle = await this.folder!.getFileHandle(name, { create: true });
        const writer = await handle.createWritable();
        this.writers.add(writer);
        return {
            writer, file: async () => {
                this.writers.delete(writer);
                return handle.getFile();
            }
        };
    }

    async clear() {
        await Promise.all([...this.writers].map(w => w.abort().catch(() => {})));
        this.writers.clear();
        await this.root?.removeEntry(this.name, { recursive: true }).catch(() => {});
    }
}
