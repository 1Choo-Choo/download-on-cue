export const VIDEO_QUALITIES = ['best','2160','1440','1080','720','480','360'] as const;
export type VideoPreferences = {
    setting_web_quality: typeof VIDEO_QUALITIES[number];
    setting_web_ask: boolean;
    setting_web_previews: boolean;
    setting_web_sidebar: boolean;
    setting_web_folder: string;
};
export const VIDEO_DEFAULTS: Readonly<VideoPreferences> = {
    setting_web_quality:'best',
    setting_web_ask:false,
    setting_web_previews:true,
    setting_web_sidebar:true,
    setting_web_folder:''
};
export const VIDEO_KEYS = Object.keys(VIDEO_DEFAULTS) as (keyof VideoPreferences)[];

// A single filename component under Firefox's Downloads directory. Validate again at save time.
export function isVideoFolder(value:unknown):value is string {
    return typeof value === 'string' && value.length <= 80 && value.trim() === value
        && !/^[.]|[.]$|[\p{Cc}\p{Cf}\p{Cs}<>:"/\\|?*]|%(?:2f|5c|2e)/iu.test(value)
        && !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(value);
}

export function normalizeVideoPreferences(values:Record<string,unknown>):VideoPreferences {
    const prefs = { ...VIDEO_DEFAULTS };
    for (const key of VIDEO_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(values,key)) continue;
        const v = values[key];
        if (key === 'setting_web_quality') {
            const quality = VIDEO_QUALITIES.find(q=>q===v);
            if (quality) prefs[key] = quality;
        } else if (key === 'setting_web_folder') {
            if (isVideoFolder(v)) prefs[key] = v;
        } else if (typeof v === 'boolean') prefs[key] = v;
    }
    return prefs;
}

export async function getVideoPreferences():Promise<VideoPreferences> {
    try { return normalizeVideoPreferences(await browser.storage.sync.get(VIDEO_KEYS)); }
    catch { return { ...VIDEO_DEFAULTS }; }
}
