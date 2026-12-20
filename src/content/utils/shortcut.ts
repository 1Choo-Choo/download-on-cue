import type { StorageSettings } from './storage';

export function shortcutSelector(event: KeyboardEvent, settings: StorageSettings) {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey ||
        !event.altKey || !event.shiftKey || !/^Key[A-Z]$/.test(event.code)) return;
    const key = event.code.slice(3);
    if (key === settings.setting_download_key) return '.download-btn';
    if (key === settings.setting_zip_key) return '.zip-btn';
}

function editable(element: Element | null) {
    return element instanceof HTMLElement && (element.isContentEditable ||
        !!element.closest('input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"],[role="combobox"]'));
}

export function handleShortcut(event: KeyboardEvent, settings: StorageSettings) {
    const selector = shortcutSelector(event, settings);
    if (!selector || !event.isTrusted || document.hidden || document.designMode === 'on' ||
        editable(document.activeElement) || event.composedPath().some(node => node instanceof Element && editable(node))) return;
    const candidates = [...document.querySelectorAll<HTMLButtonElement>('button[data-downloader="true"]' + selector)]
        .filter(button => {
            const rect = button.getBoundingClientRect();
            if (!rect.width || !rect.height || button.closest('[inert],[hidden],[aria-hidden="true"]')) return false;
            const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            return !!top && button.contains(top);
        });
    // With several posts in view, require a clear target.
    const focused = document.activeElement?.closest('article');
    const chosen = candidates.length === 1 ? candidates : candidates.filter(button =>
        focused ? focused.contains(button) : button.closest('article')?.matches(':hover'));
    if (chosen.length !== 1 || chosen[0].hasAttribute('aria-busy')) return;
    event.preventDefault();
    event.stopPropagation();
    chosen[0].click();
}
