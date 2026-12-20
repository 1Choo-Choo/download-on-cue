import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
    entryPoints: ['src/popup/backup.ts'], format: 'esm', bundle: true, write: false,
});
const {
    backupFilename, decodeSettings, encodeSettings, keys, maxBytes, previewSettings,
    readSettingsFile, reviewedChanges,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

// Keep a fixed 2.8.13 fixture independent of the current exporter.
const legacy = {
    format: 'instagram-downloader-settings-1',
    settings: {
        setting_show_open_in_new_tab_icon: true,
        setting_show_zip_download_icon: true,
        setting_enable_video_controls: true,
        setting_enable_explore_video_clickthrough: true,
        setting_format_replace_jpeg_with_jpg: true,
        setting_format_use_indexing: true,
        setting_enable_datetime_format: true,
        setting_format_filename: '{username}-{id}-{datetime}',
        setting_format_datetime: 'YYYYMMDD_HHmmss',
        setting_include_caption: true,
        setting_quality_fallback: false,
        setting_download_key: '',
        setting_zip_key: '',
    },
};
const web = {
    setting_web_quality: '720', setting_web_ask: true, setting_web_sidebar: false,
    setting_web_previews: false, setting_web_folder: 'Clips vidéo 🎬',
};
const other = { setting_enable_threads: true, permissions: ['site grant'], mediaSession: 'private' };
const v2 = JSON.parse(encodeSettings({}));
const fileWith = (backup, overrides) => JSON.stringify({ ...backup, settings: { ...backup.settings, ...overrides } });

test('a new export has exactly the 18 portable preferences and preserves Unicode', () => {
    const values = { ...legacy.settings, ...web, setting_format_filename: '外出 {username}' };
    const text = encodeSettings({ ...other, ...values });
    assert.equal(backupFilename, 'Download-on-Cue-settings.json');
    assert.deepEqual(JSON.parse(text), { format: 'download-on-cue-settings-2', settings: values });
    assert.deepEqual(decodeSettings(text), values);
    assert.equal(encodeSettings(decodeSettings(text)), text);
    for (const quality of ['best', '2160', '1440', '1080', '720', '480', '360']) {
        assert.equal(decodeSettings(fileWith(v2, { setting_web_quality: quality })).setting_web_quality, quality);
    }
});

test('an older backup changes only reviewed original settings and preserves current video choices', () => {
    const current = { ...web, ...other, setting_download_key: 'Y' };
    const text = fileWith(legacy, { setting_download_key: 'D', setting_include_caption: false });
    const preview = previewSettings(current, { action: 'import', text });
    assert.equal(preview.action, 'legacy');
    assert.deepEqual(preview.changed, ['setting_include_caption', 'setting_download_key']);
    assert.equal(preview.before.setting_download_key, 'Y');
    assert.equal(preview.before.setting_include_caption, true);
    assert.deepEqual(preview.after, { ...JSON.parse(text).settings, ...web });
    assert.deepEqual(decodeSettings(text, current), preview.after);
    assert.deepEqual(reviewedChanges(preview, current), { setting_include_caption: false, setting_download_key: 'D' });
    const malformed = { ...current, setting_web_folder: '../unsafe', setting_web_ask: 1 };
    const repair = previewSettings(malformed, { action: 'import', text });
    assert.deepEqual(reviewedChanges(repair, malformed), reviewedChanges(preview, current));
});

test('an import previews exact differences and leaves unrelated data alone', () => {
    const current = { ...web, ...other };
    const changes = { setting_web_quality: '1080', setting_web_folder: '', setting_web_ask: false };
    const text = encodeSettings({ ...current, ...changes });
    const preview = previewSettings(current, { action: 'import', text });
    assert.equal(preview.action, 'import');
    assert.deepEqual(preview.changed, ['setting_web_quality', 'setting_web_ask', 'setting_web_folder']);
    for (const key of preview.changed) {
        assert.equal(preview.before[key], current[key]);
        assert.equal(preview.after[key], changes[key]);
        assert.equal(current[key], web[key]);
    }
    const unrelated = { ...current, setting_enable_threads: false, permissions: [], mediaSession: 'new' };
    assert.deepEqual(reviewedChanges(preview, unrelated), changes);
    const restored = { ...current, ...changes };
    const same = previewSettings(restored, { action: 'import', text });
    assert.deepEqual(same.changed, []);
    assert.deepEqual(reviewedChanges(same, restored), {});
});

test('reset can repair invalid values and restores only the reviewed portable defaults', () => {
    const current = { ...other, ...web, ...legacy.settings, setting_format_filename: null,
        setting_download_key: 'X', setting_zip_key: 'X' };
    assert.throws(() => encodeSettings(current));
    const preview = previewSettings(current, { action: 'reset' });
    assert.equal(preview.action, 'reset');
    assert.equal(preview.before.setting_format_filename, null);
    assert.deepEqual(preview.after, {
        ...legacy.settings, setting_web_quality: 'best', setting_web_ask: false, setting_web_sidebar: true,
        setting_web_previews: true, setting_web_folder: '',
    });
    const patch = reviewedChanges(preview, current);
    assert.equal(Object.keys(patch).length, 8);
    assert.deepEqual({ ...current, ...patch }, { ...other, ...preview.after });
    assert.deepEqual(previewSettings(other, { action: 'reset' }).changed, []);
});

test('changes to any portable preference invalidate a pending reset or import', () => {
    const current = { ...web, setting_include_caption: false };
    for (const request of [
        { action: 'reset' }, { action: 'import', text: JSON.stringify(legacy) },
        { action: 'import', text: encodeSettings({}) },
    ]) {
        const preview = previewSettings(current, request);
        for (const key of keys) {
            const value = preview.before[key];
            const changed = typeof value === 'boolean' ? !value : value + 'A';
            assert.throws(() => reviewedChanges(preview, { ...current, [key]: changed }), /changed since the preview/);
        }
    }
});

test('backup schemas reject missing keys, unknown fields and mixed versions', () => {
    for (const schema of [legacy, v2]) {
        for (const key of Object.keys(schema.settings)) {
            assert.throws(() => decodeSettings(fileWith(schema, { [key]: undefined })), /missing/);
        }
        for (const key of ['setting_enable_threads', 'permissions', '__proto__', 'constructor']) {
            assert.throws(() => decodeSettings(fileWith(schema, { [key]: true })), /unexpected/);
        }
        assert.throws(() => decodeSettings(JSON.stringify({ ...schema, unknown: true })), /Unrecognized/);
        assert.throws(() => decodeSettings(JSON.stringify({ ...schema, format: 'future' })), /Unrecognized/);
    }
    assert.throws(() => decodeSettings(fileWith(legacy, web)), /unexpected/);
    assert.throws(() => decodeSettings(JSON.stringify({ ...v2, settings: legacy.settings })), /missing/);
});

test('imports reject unsafe paths, unsupported values and type coercion', () => {
    for (const folder of [null, 42, '..', '../clips', 'a\\b', 'x%2Fy', 'C:', 'NUL.mp4', 'COM1',
        ' space', 'trailing.', 'a'.repeat(81), 'a\u202eb']) {
        assert.throws(() => decodeSettings(fileWith(v2, { setting_web_folder: folder })), /folder/);
    }
    for (const quality of ['4k', '720p', 720, 'BEST', '', null]) {
        assert.throws(() => decodeSettings(fileWith(v2, { setting_web_quality: quality })), /quality/);
    }
    for (const key of ['setting_web_ask', 'setting_web_sidebar', 'setting_web_previews']) {
        for (const bad of [1, 'false', null]) {
            assert.throws(() => decodeSettings(fileWith(v2, { [key]: bad })), /Check/);
        }
    }
    for (const schema of [legacy, v2]) {
        assert.throws(() => decodeSettings(fileWith(schema, { setting_format_filename: 'a\u202eb' })), /Filename/);
        assert.throws(() => decodeSettings(fileWith(schema, { setting_format_datetime: '   ' })), /Date/);
        assert.throws(() => decodeSettings(fileWith(schema, { setting_zip_key: 'X', setting_download_key: 'X' })), /shortcuts/);
    }
});

test('file input checks byte limits before reading, rejects broken UTF-8 and accepts a BOM', async () => {
    const file = parts => new File(parts, backupFilename);
    const text = JSON.stringify(legacy);
    assert.equal(await readSettingsFile(file(['\uFEFF', text])), text);
    assert.deepEqual(decodeSettings('\uFEFF' + text), v2.settings);
    await assert.rejects(readSettingsFile(file([])), /empty/);
    await assert.rejects(readSettingsFile(file([Uint8Array.of(0xc0, 0xaf)])), /UTF-8/);
    await assert.rejects(readSettingsFile({ size: maxBytes + 1, arrayBuffer() { assert.fail(); } }), /16 KiB/);
    assert.throws(() => decodeSettings('é'.repeat(maxBytes / 2 + 1)), /16 KiB/);
    assert.throws(() => decodeSettings('{'), /valid JSON/);
});
