import { DEFAULT_DATETIME_FORMAT, DEFAULT_FILENAME_FORMAT } from '../constants';
import { VIDEO_DEFAULTS, VIDEO_KEYS, isVideoFolder, normalizeVideoPreferences, type VideoPreferences } from '../shared/video-preferences';

// The original v1 format covered only these keys. Keep its allowlist frozen.
const originalFields = {
    setting_show_open_in_new_tab_icon: ['New tab icon', true],
    setting_show_zip_download_icon: ['ZIP icon', true],
    setting_enable_video_controls: ['Browser controls', true],
    setting_enable_explore_video_clickthrough: ['Explore click-through', true],
    setting_format_replace_jpeg_with_jpg: ['Use .jpg', true],
    setting_format_use_indexing: ['Carousel numbering', true],
    setting_enable_datetime_format: ['Date formatting', true],
    setting_format_filename: ['Filename', DEFAULT_FILENAME_FORMAT],
    setting_format_datetime: ['Date and time', DEFAULT_DATETIME_FORMAT],
    setting_include_caption: ['ZIP caption', true],
    setting_quality_fallback: ['Smaller file fallback', false],
    setting_download_key: ['Download shortcut', ''],
    setting_zip_key: ['ZIP shortcut', ''],
} as const;

export const fields = {
    ...originalFields,
    setting_web_quality: ['Preferred quality', VIDEO_DEFAULTS.setting_web_quality],
    setting_web_ask: ['Ask where to save', VIDEO_DEFAULTS.setting_web_ask],
    setting_web_sidebar: ['Open the sidebar on selection', VIDEO_DEFAULTS.setting_web_sidebar],
    setting_web_previews: ['Show video thumbnails', VIDEO_DEFAULTS.setting_web_previews],
    setting_web_folder: ['Downloads subfolder', VIDEO_DEFAULTS.setting_web_folder],
} as const;

type OriginalKey = keyof typeof originalFields;
type OriginalPreferences = {
    [K in OriginalKey]: typeof originalFields[K][1] extends boolean ? boolean : string;
};
export type Key = keyof typeof fields;
export type Preferences = OriginalPreferences & VideoPreferences;
const originalKeys = Object.keys(originalFields) as OriginalKey[];
export const keys = Object.keys(fields) as Key[];
const legacyFormat = 'instagram-downloader-settings-1';
const format = 'download-on-cue-settings-2';
export const maxBytes = 16384;
export const backupFilename = 'Download-on-Cue-settings.json';

export function isValidTemplate(value: unknown): value is string {
    return typeof value === 'string' && !!value.trim() && value.length <= 512 &&
        !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Use defaults only for missing stored values. An import must be complete for
// its declared version. Never spread arbitrary backup or storage properties.
function snapshot(stored: Record<string, unknown>): Record<Key, unknown> {
    return Object.fromEntries(keys.map(key => [
        key, Object.hasOwn(stored, key) && stored[key] !== undefined ? stored[key] : fields[key][1],
    ])) as Record<Key, unknown>;
}

function validated(values: Record<string, unknown>): Preferences {
    for (const key of originalKeys) {
        const [label, fallback] = originalFields[key];
        const value = values[key];
        const valid = typeof fallback === 'boolean' ? typeof value === 'boolean' :
            key.endsWith('_key') ? typeof value === 'string' && /^[A-Z]?$/.test(value) : isValidTemplate(value);
        if (!valid) throw Error('Check “' + label + '”.');
    }
    if (values.setting_zip_key && values.setting_download_key === values.setting_zip_key) {
        throw Error('Choose different shortcuts.');
    }
    const normalized = normalizeVideoPreferences(values);
    if (!isVideoFolder(values.setting_web_folder)) {
        throw Error('Use one valid folder name or leave the video download folder empty.');
    }
    for (const key of VIDEO_KEYS) {
        if (values[key] !== normalized[key]) throw Error('Check “' + fields[key][0] + '”.');
    }
    return Object.fromEntries(keys.map(key => [key, values[key]])) as Preferences;
}

export function encodeSettings(values: Record<string, unknown>) {
    if (!isRecord(values)) throw Error('Could not read settings.');
    return JSON.stringify({ format, settings: validated(snapshot(values)) }, null, 2);
}

export async function readSettingsFile(file: File) {
    if (file.size > maxBytes) throw Error('Choose a settings file up to 16 KiB.');
    if (!file.size) throw Error('The settings file is empty.');
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
        throw Error('Could not read the file. Choose a UTF-8 JSON backup.');
    }
}

function readBackup(text: string, current: Record<string, unknown>) {
    if (new TextEncoder().encode(text).length > maxBytes) throw Error('Choose a settings file up to 16 KiB.');
    let backup: unknown;
    try { backup = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch { throw Error('Choose a valid JSON settings backup.'); }
    if (!isRecord(backup) || !Object.hasOwn(backup, 'format') || !Object.hasOwn(backup, 'settings') ||
        Object.keys(backup).length !== 2 || (backup.format !== format && backup.format !== legacyFormat)) {
        throw Error('Unrecognized settings backup. Choose a file exported by this extension.');
    }
    const legacy = backup.format === legacyFormat;
    const settings = backup.settings;
    const expected = legacy ? originalKeys : keys;
    if (!isRecord(settings) || Object.keys(settings).length !== expected.length ||
        expected.some(key => !Object.hasOwn(settings, key))) {
        throw Error('The backup has missing or unexpected settings.');
    }
    const after = validated(legacy ? { ...settings, ...normalizeVideoPreferences(current) } : settings);
    return { legacy, after };
}

export function decodeSettings(text: string, current: Record<string, unknown> = {}): Preferences {
    return readBackup(text, current).after;
}

export interface SettingsPreview {
    action: 'reset' | 'import' | 'legacy';
    before: Record<Key, unknown>;
    after: Preferences;
    changed: Key[];
}

export function previewSettings(current: Record<string, unknown>,
    request: { action: 'reset' } | { action: 'import'; text: string }): SettingsPreview {
    // Even a malformed stored value must be repairable by a previewed reset.
    const before = snapshot(current);
    const { after, legacy } = request.action === 'reset'
        ? { after: validated(snapshot({})), legacy: false }
        : readBackup(request.text, current);
    const changed = (legacy ? originalKeys : keys).filter(k => before[k] !== after[k]);
    return { action: legacy ? 'legacy' : request.action, before, after, changed };
}

export function reviewedChanges(preview: SettingsPreview, current: Record<string, unknown>) {
    const now = snapshot(current);
    if (keys.some(key => JSON.stringify(now[key]) !== JSON.stringify(preview.before[key]))) {
        throw Error('Preferences changed since the preview. Review them again before applying.');
    }
    // Only write actual differences. In particular, a v1 import never writes
    // video preferences, even when a stored video value needs normalization.
    return Object.fromEntries(preview.changed.map(key => [key, preview.after[key]])) as Partial<Preferences>;
}
