import React, { useRef, useState } from 'react';
import {
    backupFilename, encodeSettings, fields, keys, previewSettings, readSettingsFile, reviewedChanges,
    type Key, type Preferences, type SettingsPreview
} from './backup';

function display(key: Key, value: unknown) {
    if (typeof value !== typeof fields[key][1]) return 'Invalid stored value';
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    if (typeof value !== 'string') return 'Invalid stored value';
    if (key === 'setting_web_quality') {
        if (value === 'best') return 'Best available';
        if (/^\d+$/.test(value)) return 'Up to ' + value + 'p';
    }
    if (key === 'setting_web_folder' && !value) return 'Default downloads folder';
    if (key === 'setting_download_key' || key === 'setting_zip_key') {
        if (!value) return 'Off';
        if (/^[A-Z]$/.test(value)) return 'Alt + Shift + ' + value;
    }
    // Quotes keep an empty string or trailing spaces visible in the preview.
    return JSON.stringify(value).replace(/[\u202a-\u202e\u2066-\u2069]/g,
        char => '\\u' + char.charCodeAt(0).toString(16));
}

async function readCurrent() {
    try {
        return await chrome.storage.sync.get(keys);
    } catch {
        throw Error('Could not read your current preferences. Try again.');
    }
}

export function Backup({ applied }: { applied: (values: Preferences) => void }) {
    const file = useRef<HTMLInputElement>(null);
    const running = useRef(false);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [preview, setPreview] = useState<SettingsPreview>();

    async function run(task: () => Promise<void>) {
        if (running.current) return;
        running.current = true;
        setBusy(true);
        setMessage('');
        try {
            await task();
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Could not complete the settings request.');
        } finally {
            running.current = false;
            setBusy(false);
        }
    }

    async function exportFile() {
        const text = encodeSettings(await readCurrent());
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        link.download = backupFilename;
        try {
            document.body.append(link);
            link.click();
            setMessage('Settings export started.');
        } finally {
            link.remove();
            setTimeout(() => URL.revokeObjectURL(link.href), 10000);
        }
    }

    async function review(request: { action: 'reset' } | { action: 'import'; file: File }) {
        setPreview(undefined);
        const input = request.action === 'import'
            ? { action: 'import' as const, text: await readSettingsFile(request.file) }
            : request;
        const next = previewSettings(await readCurrent(), input);
        if (!next.changed.length) {
            setMessage(next.action === 'reset' ? 'Preferences already match the defaults.' : 'These settings already match.');
            return;
        }
        setPreview(next);
        const count = next.changed.length;
        const action = next.action === 'reset' ? 'resetting' : 'importing';
        setMessage('Review ' + count + (count === 1 ? ' change' : ' changes') + ' before ' + action + '.');
    }

    function inspect(input: HTMLInputElement) {
        const selected = input.files?.[0];
        input.value = '';
        if (selected) void run(() => review({ action: 'import', file: selected }));
    }

    async function apply() {
        if (!preview) return;
        const now = await readCurrent();
        let changes;
        try {
            changes = reviewedChanges(preview, now);
        } catch (error) {
            setPreview(undefined);
            throw error;
        }
        try {
            await chrome.storage.sync.set(changes);
        } catch {
            throw Error('Could not save preferences. Review the changes and try again.');
        }
        setPreview(undefined);
        applied(preview.after);
        setMessage(preview.action === 'reset' ? 'Default preferences restored.' : 'Settings restored.');
    }

    return (
        <div className="backup" aria-busy={busy}>
            <div className="backup-actions">
                <button id="export-settings" type="button" disabled={busy} onClick={() => void run(exportFile)}>Export settings</button>
                <button id="import-settings" type="button" disabled={busy} onClick={() => file.current?.click()}>Import settings</button>
                <button id="reset-settings" type="button" disabled={busy}
                    onClick={() => void run(() => review({ action: 'reset' }))}>Reset preferences</button>
            </div>
            <label hidden>Choose a settings backup
                <input id="backup-file" type="file" ref={file} accept=".json,application/json" disabled={busy}
                    onChange={event => inspect(event.currentTarget)} />
            </label>
            <p className="hint">Backups include Instagram and website video preferences. Site access and Threads activation stay unchanged.</p>
            <div role="status" aria-atomic="true">{message}</div>
            {preview && <div className="backup-preview">
                {preview.action === 'legacy' && <p className="hint">This older backup leaves website video preferences unchanged.</p>}
                <ul className="backup-changes" tabIndex={0} aria-label="Preference changes from current to new values">
                    {preview.changed.map(key => (
                        <li key={key}>
                            <strong>{fields[key][0]}</strong>{' '}
                            <bdi style={{ whiteSpace: 'pre-wrap' }}>{display(key, preview.before[key])}</bdi>
                            {' → '}
                            <bdi style={{ whiteSpace: 'pre-wrap' }}>{display(key, preview.after[key])}</bdi>
                        </li>
                    ))}
                </ul>
                <div className="backup-actions">
                    <button type="button" id="apply-settings" disabled={busy} onClick={() => void run(apply)}>
                        {preview.action === 'reset' ? 'Confirm reset' : 'Apply changes'}
                    </button>
                    <button type="button" id="cancel-settings" disabled={busy} onClick={() => {
                        setPreview(undefined);
                        setMessage(preview.action === 'reset' ? 'Reset cancelled.' : 'Import cancelled.');
                    }}>Cancel</button>
                </div>
            </div>}
        </div>
    );
}
