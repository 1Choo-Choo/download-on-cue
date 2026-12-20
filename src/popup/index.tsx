import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.scss';

import { formatFilename } from '../content/utils/filename';
import { MediaType, DEFAULT_DATETIME_FORMAT, DEFAULT_FILENAME_FORMAT } from '../constants';
import { VIDEO_QUALITIES, isVideoFolder, normalizeVideoPreferences } from '../shared/video-preferences';
import { fields, isValidTemplate, keys, type Preferences } from './backup';
import { Backup } from './SettingsBackup';
import SettingItem from './SettingItem';

type Settings = Preferences & { setting_enable_threads: boolean };
type Toggle = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];
type TextField = 'setting_format_filename' | 'setting_format_datetime' | 'setting_web_folder';
const settingKeys = [...keys, 'setting_enable_threads'];
const sections = { videos: 'Videos', instagram: 'Instagram & Threads', backup: 'Backup' };
type Section = keyof typeof sections;
const tabs = Object.keys(sections) as Section[];
const full = location.pathname.endsWith('/options/index.html');
const from = new URLSearchParams(location.search).get('from');
const queue = from === 'popup' || from === 'sidebar' ? from : null;
const api = typeof browser === 'undefined' ? chrome : browser;
const access = {
    instagram: { origins: ['https://www.instagram.com/*'] },
    threads: { origins: ['https://www.threads.com/*'] },
};

function readSettings(raw: Record<string, unknown>): Settings {
    const values = Object.fromEntries(keys.map(key => {
        const fallback = fields[key][1];
        const value = raw[key];
        const valid = typeof fallback === 'boolean' ? typeof value === 'boolean'
            : key.endsWith('_key') ? typeof value === 'string' && /^[A-Z]?$/.test(value)
            : isValidTemplate(value);
        return [key, valid ? value : fallback];
    })) as Preferences;
    return { ...values, ...normalizeVideoPreferences(raw), setting_enable_threads: raw.setting_enable_threads === true };
}

function invalid(key: TextField, text: string) {
    if (key === 'setting_web_folder') {
        return isVideoFolder(text) ? '' : 'Enter one valid folder name up to 80 characters, or leave it blank. Paths and reserved names cannot be used.';
    }
    if (!isValidTemplate(text)) return 'Use a nonempty template up to 512 characters without control characters.';
    if (key === 'setting_format_filename' && /[{}]/.test(text.replace(/\{(?:username|id|datetime|type|index)\}/g, ''))) {
        return 'Check the braces and use only the filename tags shown below.';
    }
    return '';
}

function App() {
    const [section, setSection] = useState<Section>(queue ? 'videos' : 'instagram');
    const [settings, setSettings] = useState<Settings>(() => readSettings({}));
    const [loaded, setLoaded] = useState(false);
    const [failed, setFailed] = useState(false);
    const [retry, setRetry] = useState(0);
    const [allowed, setAllowed] = useState({ instagram: false, threads: false });
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [drafts, setDrafts] = useState<Partial<Record<TextField, string>>>({});
    const edits = useRef<Partial<Record<TextField, { value: string; timer: number }>>>({});

    useEffect(() => {
        if (!notice) return;
        const timer = window.setTimeout(() => setNotice(''), 1800);
        return () => window.clearTimeout(timer);
    }, [notice]);

    useEffect(() => {
        let active = true;
        let revision = 0;
        const read = async () => {
            const current = ++revision;
            try {
                const values = await chrome.storage.sync.get(settingKeys);
                if (active && current === revision) {
                    setSettings(readSettings(values));
                    setFailed(false);
                    setLoaded(true);
                }
            } catch {
                if (active && current === revision) setFailed(true);
            }
        };
        const changed = (changes: Record<string, unknown>, area: string) => {
            if (area === 'sync' && settingKeys.some(key => Object.hasOwn(changes, key))) void read();
        };
        chrome.storage.onChanged.addListener(changed);
        void read();
        return () => {
            active = false;
            chrome.storage.onChanged.removeListener(changed);
        };
    }, [retry]);

    useEffect(() => {
        let revision = 0;
        const refresh = async () => {
            const current = ++revision;
            try {
                const [instagram, threads] = await Promise.all([
                    api.permissions.contains(access.instagram), api.permissions.contains(access.threads),
                ]);
                if (revision === current) setAllowed({ instagram, threads });
            } catch {
                if (revision === current) setError('Could not check site access. Review permissions in Firefox Add-ons.');
            }
        };
        void refresh();
        api.permissions.onAdded.addListener(refresh);
        api.permissions.onRemoved.addListener(refresh);
        return () => {
            revision++;
            api.permissions.onAdded.removeListener(refresh);
            api.permissions.onRemoved.removeListener(refresh);
        };
    }, []);

    async function requestAccess(site: keyof typeof access) {
        const name = site === 'threads' ? 'Threads' : 'Instagram';
        setError('');
        try {
            const granted = await api.permissions.request(access[site]);
            setAllowed(current => ({ ...current, [site]: granted }));
            if (!granted) setError(name + ' access was declined. You can try again here.');
            return granted;
        } catch {
            setError('Could not request ' + name + ' access. Check permissions in Firefox Add-ons.');
            return false;
        }
    }

    async function persist(patch: Partial<Settings>, message = 'Saved') {
        setError('');
        try {
            await chrome.storage.sync.set(patch);
            setSettings(current => ({ ...current, ...patch }));
            setNotice(message);
            return true;
        } catch {
            setNotice('');
            setError('Could not save changes. Check Firefox storage and try again.');
            return false;
        }
    }

    // Preview immediately. Group typing into one write, and flush a valid edit
    // when focus leaves the field or Firefox closes the compact view.
    function clearDraft(key: TextField) {
        window.clearTimeout(edits.current[key]?.timer);
        delete edits.current[key];
        setDrafts(current => {
            const next = { ...current };
            delete next[key];
            return next;
        });
    }
    function commit(key: TextField) {
        const edit = edits.current[key];
        if (!edit) return;
        window.clearTimeout(edit.timer);
        delete edits.current[key];
        void persist({ [key]: edit.value }).then(() => {
            setDrafts(current => {
                if (current[key] !== edit.value) return current;
                const next = { ...current };
                delete next[key];
                return next;
            });
        });
    }
    useEffect(() => {
        const flush = () => (Object.keys(edits.current) as TextField[]).forEach(commit);
        window.addEventListener('pagehide', flush);
        return () => window.removeEventListener('pagehide', flush);
    }, []);

    function edit(key: TextField, value: string) {
        window.clearTimeout(edits.current[key]?.timer);
        delete edits.current[key];
        setDrafts(current => ({ ...current, [key]: value }));
        setNotice('');
        if (!invalid(key, value)) {
            edits.current[key] = { value, timer: window.setTimeout(() => commit(key), 160) };
        }
    }

    function textField(key: TextField, id: string, label: string, help: string, placeholder = '') {
        const value = drafts[key] ?? settings[key];
        const issue = drafts[key] == null ? '' : invalid(key, value);
        return (
            <div className="group">
                <label htmlFor={id}>{label}</label>
                <input type="text" id={id} value={value} placeholder={placeholder}
                    autoComplete="off" spellcheck={false}
                    aria-invalid={!!issue} aria-describedby={id + '-help' + (issue ? ' ' + id + '-error' : '')}
                    onInput={e => edit(key, e.currentTarget.value)}
                    onBlur={() => commit(key)}
                    onKeyDown={e => {
                        if (e.key === 'Enter') commit(key);
                        if (e.key === 'Escape' && drafts[key] != null) {
                            e.preventDefault();
                            clearDraft(key);
                        }
                    }}
                />
                <p className="hint" id={id + '-help'}>{help}</p>
                {issue && <div className="field-error" id={id + '-error'} role="alert">
                    {issue} <button type="button" onClick={() => clearDraft(key)}>Undo edit</button>
                </div>}
            </div>
        );
    }

    function toggle(id: Toggle, label: string, hint?: string) {
        const threads = id === 'setting_enable_threads';
        return <SettingItem id={id} label={label} hint={hint}
            value={settings[id] && (!threads || allowed.threads)}
            save={async next => {
                if (threads && next && !allowed.threads && !await requestAccess('threads')) return false;
                return persist({ [id]: next });
            }} />;
    }

    function shortcut(zip: boolean) {
        const id = zip ? 'setting_zip_key' : 'setting_download_key';
        const other = zip ? settings.setting_download_key : settings.setting_zip_key;
        return (
            <div className="choice shortcut">
                <label htmlFor={id}>{zip ? 'ZIP shortcut' : 'Download shortcut'}</label>
                <select id={id} value={settings[id]} onChange={async e => {
                    const field = e.currentTarget;
                    const value = field.value;
                    if (value && value === other) {
                        setError('Choose different letters for the two shortcuts.');
                        field.value = settings[id];
                    } else if (!await persist({ [id]: value })) field.value = settings[id];
                }}>
                    <option value="">Off</option>
                    {[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter =>
                        <option key={letter} value={letter} disabled={letter === other}>Alt + Shift + {letter}</option>)}
                </select>
            </div>
        );
    }

    function preview(reel: boolean, missing = false) {
        const name = formatFilename({
            url: '', username: missing ? undefined : 'example', id: '12345',
            datetime: missing ? undefined : '2026-06-15T14:30:00',
            type: reel ? MediaType.Reel : MediaType.Post, index: reel ? undefined : 2,
        }, { ...settings, ...drafts });
        return name + (reel ? '.mp4' : settings.setting_format_replace_jpeg_with_jpg ? '.jpg' : '.jpeg');
    }
    function resetFormats() {
        clearDraft('setting_format_filename');
        clearDraft('setting_format_datetime');
        void persist({
            setting_format_filename: DEFAULT_FILENAME_FORMAT, setting_format_datetime: DEFAULT_DATETIME_FORMAT,
        }, 'Templates restored');
    }

    function choose(tab: Section) {
        setSection(tab);
        setNotice('');
        window.scrollTo(0, 0);
    }
    function panel(tab: Section) {
        return {
            id: tab + '-settings',
            hidden: !full && section !== tab,
            role: full ? 'region' : 'tabpanel',
            'aria-labelledby': (full ? 'title-' : 'tab-') + tab,
            className: 'section ' + tab,
        } as const;
    }
    const hasDate = (drafts.setting_format_filename ?? settings.setting_format_filename).includes('{datetime}');
    const accessPrompt = !allowed.instagram && <div id="permissions-request">
        <p>Allow access to www.instagram.com to download photos, videos and ZIPs.</p>
        <button type="button" className="primary" id="enable-permissions"
            onClick={() => void requestAccess('instagram')}>Allow Instagram access</button>
    </div>;
    return (
        <main className={'container ' + (full ? 'full' : 'compact')}>
            <header>
                <div className="brand">
                    <img src="../icons/tide.svg" width="23" height="23" alt="" />
                    <h1>Download on Cue <span>Settings</span></h1>
                    <span className="saved" role="status">{!error && section !== 'backup' && notice}</span>
                </div>
                {full && loaded && accessPrompt}
                {!full && <div role="tablist" aria-label="Settings sections">
                    {tabs.map((tab, index) => (
                        <button key={tab} id={'tab-' + tab} role="tab" type="button"
                            aria-selected={section === tab} aria-controls={tab + '-settings'}
                            tabIndex={section === tab ? 0 : -1} onClick={() => choose(tab)}
                            onKeyDown={e => {
                                const next = e.key === 'ArrowRight' ? (index + 1) % tabs.length :
                                    e.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length :
                                    e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
                                if (next < 0) return;
                                e.preventDefault();
                                choose(tabs[next]);
                                document.getElementById('tab-' + tabs[next])?.focus();
                            }}>{sections[tab]}</button>
                    ))}
                </div>}
                {error && <div className="error" role="alert">{error}</div>}
            </header>
            {failed ? <div className="error" role="alert">Could not load settings.
                <button type="button" id="retry-settings" onClick={() => setRetry(n => n + 1)}>Try again</button>
            </div> : !loaded ? <p className="loading" role="status">Loading settings…</p> :
            <div className="settings">
                <section {...panel('videos')}>
                    <h2 id="title-videos">Video downloads</h2>
                    <p className="hint">Applies to new selections outside Instagram and Threads. You still confirm each download.</p>
                    <div className="choice quality">
                        <label htmlFor="setting_web_quality">Preferred quality</label>
                        <select id="setting_web_quality" value={settings.setting_web_quality}
                            aria-describedby="quality-help" onChange={async e => {
                                const control = e.currentTarget;
                                const quality = normalizeVideoPreferences({ setting_web_quality: control.value }).setting_web_quality;
                                if (!await persist({ setting_web_quality: quality })) control.value = settings.setting_web_quality;
                            }}>
                            <option value="best">Best available</option>
                            {VIDEO_QUALITIES.filter(q => q !== 'best').map(q =>
                                <option key={q} value={q}>Up to {q}p</option>)}
                        </select>
                    </div>
                    <p id="quality-help" className="hint">{settings.setting_web_quality === 'best'
                        ? 'Start with the highest available resolution.'
                        : 'If every option is higher, start with the closest one.'}</p>
                    {textField('setting_web_folder', 'setting_web_folder', 'Downloads subfolder',
                        'Leave blank for the default folder, or enter a single folder name.', 'e.g. Videos')}
                    {toggle('setting_web_ask', 'Ask where to save', 'You can change this for each video.')}
                    <h3>Video queue</h3>
                    {toggle('setting_web_sidebar', 'Open the sidebar on selection', 'When off, open the toolbar queue within 10 minutes.')}
                    {toggle('setting_web_previews', 'Show video thumbnails', 'Use one frame from the selected video when available.')}
                </section>

                <section {...panel('instagram')}>
                    <h2 id="title-instagram">Instagram</h2>
                    {!full && accessPrompt}
                    {toggle('setting_show_open_in_new_tab_icon', 'Show the Open in new tab icon')}
                    {toggle('setting_show_zip_download_icon', 'Show the Download ZIP icon')}
                    {toggle('setting_enable_video_controls', 'Show Firefox video controls')}
                    {toggle('setting_enable_explore_video_clickthrough', 'Open posts when clicking Explore videos')}

                    <h3>File names</h3>
                    {toggle('setting_format_replace_jpeg_with_jpg', 'Use .jpg for JPEG photos')}
                    {toggle('setting_format_use_indexing', 'Number carousel slides')}
                    {textField('setting_format_filename', 'filename-format', 'Filename template',
                        'Tags  {username}  {id}  {datetime}  {type}  {index}')}
                    {toggle('setting_enable_datetime_format', 'Format dates and times',
                        settings.setting_enable_datetime_format ? undefined : 'Dates use Unix time.')}
                    {settings.setting_enable_datetime_format && textField('setting_format_datetime', 'datetime-format',
                        'Date and time template', hasDate ? 'Use YYYY for the year, MM for the month and DD for the day.'
                            : 'Include {datetime} in the filename to show the date.')}
                    <div className="samples" aria-live="polite">
                        <b>Filename preview</b>
                        <div>Slide 2 <samp id="preview-slide">{preview(false)}</samp></div>
                        <div>Reel <samp id="preview-reel">{preview(true)}</samp></div>
                        <div>Missing date or owner <samp id="preview-missing">{preview(false, true)}</samp></div>
                    </div>
                    <button id="reset-formats" type="button" onClick={resetFormats}>Reset filename and date templates</button>
                    <details className="download-options">
                        <summary>More download options</summary>
                        <p className="hint">With carousel numbering on, use {'{index}'} for 01, 02 and so on.</p>
                        {toggle('setting_include_caption', 'Include caption.txt in ZIPs')}
                        {toggle('setting_quality_fallback', 'Try a smaller version if unavailable')}
                        {shortcut(false)}
                        {shortcut(true)}
                        <p className="hint">Focus a post or point to it. Shortcuts pause while you type. The ZIP shortcut needs a visible ZIP icon.</p>
                    </details>
                    <h3>Threads</h3>
                    {toggle('setting_enable_threads', 'Enable Threads downloads',
                        allowed.threads ? 'Firefox has access to www.threads.com.' : 'Enabling this requests access to www.threads.com.')}
                </section>

                <section {...panel('backup')} onClickCapture={() => setNotice('')}>
                    <h2 id="title-backup">Backup and restore</h2>
                    <Backup applied={values => {
                        for (const key of Object.keys(edits.current) as TextField[]) clearDraft(key);
                        setDrafts({});
                        setSettings(current => ({ ...current, ...values }));
                        setNotice('');
                        setError('');
                    }} />
                </section>
            </div>}
            <footer>
                {queue && !full ? <a id="back-to-queue" href={'../stream/index.html#' + queue}>← Back to video queue</a>
                    : <a className="github" href={api.runtime.getManifest().homepage_url}
                        target="_blank" rel="noopener noreferrer">Download on Cue on GitHub</a>}
                {full ? <a id="license" href="../NOTICE.txt" target="_blank" rel="noopener noreferrer">License and credits</a>
                    : <button id="open-settings" type="button" onClick={async () => {
                        try { await api.runtime.openOptionsPage(); }
                        catch { setError('Could not open full settings. Open Download on Cue in Firefox Add-ons.'); }
                    }}>Full settings <span aria-hidden="true">↗</span></button>}
            </footer>
        </main>
    );
}

createRoot(document.getElementById('root')!).render(<App />);
