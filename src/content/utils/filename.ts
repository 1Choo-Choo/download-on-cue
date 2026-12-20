import dayjs, { Dayjs } from "dayjs";
import { DEFAULT_DATETIME_FORMAT, DEFAULT_FILENAME_FORMAT, MediaType } from "../../constants";
import { storageCache } from "./storage";

export interface DownloadParams {
    url: string;
    alternate?: ReturnType<typeof import('./media').smallerVersion>;
    username?: string;
    datetime?: string | null | Dayjs | number;
    id?: string;
    index?: number;
    type?: MediaType;
}

export function getMediaName(url: string) {
    try {
        const urlObj = new URL(url);
        const pathnameArr = urlObj.pathname.split('/');
        const filename = pathnameArr[pathnameArr.length - 1];
        const filenameArr = filename.split('.');
        return filenameArr[0];
    } catch {
        return '';
    }
}

export function hashCode(str: string) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = (hash << 5) - hash + char;
        hash = hash & hash;
    }
    return hash >>> 0;
}

type FormatSettings = Pick<import('./storage').StorageSettings,
    'setting_format_datetime' | 'setting_format_filename' | 'setting_enable_datetime_format' | 'setting_format_use_indexing'>;

const encoder = new TextEncoder();
const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i;

function safeName(raw: string, index: string) {
    // eslint-disable-next-line no-control-regex -- strip control characters from filenames
    let name = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trimStart() || 'media';
    if (reserved.test(name)) name = '_' + name;
    // Leave room for the ZIP ordering prefix, extension and browser duplicate suffix.
    if (name.length <= 128 && encoder.encode(name).length <= 230) return name;
    const suffix = '-' + hashCode(name) + (index ? '_' + index : '');
    let result = '', bytes = suffix.length;
    for (const char of name) {
        bytes += encoder.encode(char).length;
        if (bytes > 230 || result.length + char.length + suffix.length > 128) break;
        result += char;
    }
    return result + suffix;
}

// Both the popup and the download handlers use the same formatter.
export function formatFilename({ url, username, datetime, id, index, type }: DownloadParams,
    settings: FormatSettings = storageCache.settings): string {
    const template = settings.setting_format_filename?.trim() || DEFAULT_FILENAME_FORMAT;
    const rawId = String(id || getMediaName(url) || '');
    const shortId = rawId.length > 40 ? String(hashCode(rawId)) : rawId;
    const numbered = settings.setting_format_use_indexing !== false && index !== undefined &&
        Number.isSafeInteger(index) && index > 0;
    const number = numbered ? String(index) : '';
    const customIndex = template.includes('{index}');
    const digits = number && customIndex ? number.padStart(2, '0') : number;
    const date = datetime != null && datetime !== '' ? dayjs(datetime) : null;
    const stamp = date?.isValid() ? settings.setting_enable_datetime_format === false
        ? String(date.unix()) : date.format(settings.setting_format_datetime || DEFAULT_DATETIME_FORMAT) : '';
    const fallback = (shortId || 'media') + (digits ? '_' + digits : '');
    if ((template.includes('{username}') && !username) || (template.includes('{datetime}') && !stamp) ||
        (template.includes('{id}') && !shortId)) return safeName(fallback, digits);

    // Keep legacy _1, _2 suffixes unless the template specifies its own position.
    const suffix = !customIndex && number ? '_' + number : '';
    const fields: Record<string, string> = {
        username: username || '', datetime: stamp, type: type || '', id: shortId + suffix, index: digits
    };
    const pattern = customIndex && !digits
        ? template.replace(/^\{index\}[-_. ]?|[-_. ]?\{index\}/g, '') : template;
    let filename = pattern.replace(/\{(username|datetime|type|id|index)\}/g, (_, key) => fields[key]);
    if (filename && !template.includes('{id}')) filename += suffix;
    return safeName(filename.trim() ? filename : fallback, digits);
}


