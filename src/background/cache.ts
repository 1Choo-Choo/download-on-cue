import { findValueByKey } from './fn';

type RecordEntry = {
    tab: number;
    group: string;
    id: string;
    value: any;
    expires: number;
};
const key = 'mediaSession';
const lifetime = 10 * 60 * 1000;
const budget = 3 * 1024 * 1024;
const encoder = new TextEncoder();
let queue = Promise.resolve();

function transaction<T>(work: (rows: RecordEntry[]) => T) {
    const task = queue.then(async () => {
        const old: RecordEntry[] = (await browser.storage.session.get(key))[key] ?? [];
        const now = Date.now();
        const rows = old.filter(row => row.expires > now);
        const result = work(rows);
        if (rows.length !== old.length || rows.some((row, i) => row !== old[i])) {
            if (rows.length) await browser.storage.session.set({ [key]: rows });
            else await browser.storage.session.remove(key);
        }
        return result;
    });
    queue = task.then(() => {}, () => {});
    return task;
}

export function removeCache(tab?: number) {
    return transaction(rows => {
        for (let i = rows.length - 1; i >= 0; i--) {
            if (tab === undefined ? rows[i].group === 'threads' : rows[i].tab === tab) rows.splice(i, 1);
        }
    });
}

export function readCache(tab: number, groups: string[], threads: boolean, code?: string) {
    return transaction(rows => {
        const result: Record<string, any[]> = {};
        for (const row of rows) {
            if ((code && code !== row.id) || tab !== row.tab || threads !== (row.group === 'threads') || !groups.includes(row.group)) continue;
            (result[row.group] ??= []).push(row.group === 'reels_media' ? row.value : [row.id, row.value]);
        }
        return result;
    });
}

// Only retain fields the media and filename selectors consume.
function media(item: any): any {
    if (!item) return null;
    const { pk, media_type, taken_at, expiring_at } = item;
    const candidates = (list: any) => Array.isArray(list)
        ? list.map(({ url, width, height }) => ({ url, width, height })) : undefined;
    return {
        pk, media_type, taken_at, expiring_at,
        user: item.user && { username: item.user.username },
        image_versions2: { candidates: candidates(item.image_versions2?.candidates) },
        video_versions: candidates(item.video_versions),
        carousel_media: item.carousel_media?.map(media),
    };
}

export function storeResponse(tab: number, threads: boolean, json: any) {
    const updates: RecordEntry[] = [];
    const expires = Date.now() + lifetime;
    function add(group: string, id: unknown, value: any) {
        if (id && value) updates.push({ tab, group, id: String(id), value, expires });
    }
    const data = json?.data;
    if (threads) {
        const addThread = (entry: any) => {
            const post = entry?.post || entry;
            if (!post?.code) return;
            const webp = post.giphy_media_info?.first_party_cdn_proxied_images?.fixed_height?.webp;
            const inline = post.text_post_app_info?.linked_inline_media;
            add('threads', post.code, {
                ...media(post),
                giphy_media_info: webp && { first_party_cdn_proxied_images: { fixed_height: { webp } } },
                text_post_app_info: inline && { linked_inline_media: media(inline) },
            });
        };
        const search = data?.searchResults || (!data && findValueByKey(json, 'searchResults'));
        for (const source of [data?.feedData, data?.mediaData, data?.data, search, data?.results]) {
            for (const edge of source?.edges ?? []) {
                const node = edge.node?.thread || edge.node || edge;
                for (const entry of node.text_post_app_thread?.thread_items ?? node.thread_items ?? []) addThread(entry);
            }
        }
        addThread(data?.replyPost);
        addThread(data?.data);
    } else {
        for (const [path, value] of Object.entries<any>(json?.payload?.payloads ?? {})) {
            const id = value?.result?.exports?.rootView?.props?.user_id;
            if (path.startsWith('/stories/') && id) add('stories_user_ids', path.split('/')[2], String(id));
        }
        for (const category of ['home', 'user']) {
            for (const edge of data?.['xdt_api__v1__clips__' + category + '__connection_v2']?.edges ?? []) {
                const item = edge.node?.media;
                add(category === 'home' ? 'reels_edges_data' : 'profile_reels_edges_data', item?.code, media(item));
            }
        }
        function reel(item: any, group: string) {
            if (!item?.id || !Array.isArray(item.items)) return;
            const { id, media_ids } = item;
            add(group, id, { id, media_ids, user: { username: item.user?.username }, items: item.items.map(media) });
        }
        for (const edge of data?.xdt_api__v1__feed__reels_media__connection?.edges ?? []) {
            reel(edge.node, String(edge.node?.id).startsWith('highlight:') ? 'highlights_data' : 'stories_reels_media');
        }
        for (const item of data?.xdt_api__v1__feed__reels_media?.reels_media ?? []) reel(item, 'stories_reels_media');
        for (const item of json?.reels_media ?? []) reel(item, 'reels_media');
    }
    if (!updates.length) return;
    return transaction(rows => {
        const latest = new Map<string, RecordEntry>();
        for (const row of [...rows, ...updates]) {
            const name = JSON.stringify([row.tab, row.group, row.id]);
            latest.delete(name);
            latest.set(name, row);
        }
        rows.length = 0;
        let bytes = 2;
        for (const row of [...latest.values()].reverse()) {
            const size = encoder.encode(JSON.stringify(row)).byteLength + 1;
            if (bytes + size > budget) continue;
            rows.unshift(row);
            bytes += size;
            if (rows.length === 200) break;
        }
    });
}
