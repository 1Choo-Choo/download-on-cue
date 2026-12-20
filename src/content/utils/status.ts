import { MediaError, RetryableError } from './media';

export interface ZipProgress {
    signal: AbortSignal;
    update: (text: string) => void;
}

const progress = new WeakMap<Control, ZipProgress>();
export type Control = HTMLButtonElement | HTMLVideoElement | HTMLImageElement;
const retries = new WeakMap<HTMLButtonElement, () => void>();
export function retryFromKeyboard(button: HTMLButtonElement) {
    retries.get(button)?.();
}

const retrying = new WeakSet<Control>();
export const isRetry = (control: Control) => retrying.has(control);
const active = new WeakSet<Control>();
const notices = new Map<Control, () => void>();

export function zipProgress(button: Control) {
    return progress.get(button)!;
}

export function clearNotices() {
    for (const close of notices.values()) close();
}

// The status lives outside Instagram's toolbars so it cannot move a control
// under the pointer or get clipped by the video mask.
export async function runAction(button: Control, run: () => Promise<unknown>, archive = false, retried = false) {
    if (active.has(button)) return;
    for (const [owner, close] of notices) {
        if (!active.has(owner)) close();
    }
    active.add(button);
    if (retried) retrying.add(button);
    const zip = archive || (button instanceof HTMLButtonElement && button.classList.contains('zip-btn'));
    const tab = button instanceof HTMLButtonElement && button.classList.contains('newtab-btn');
    const controller = new AbortController();
    const box = document.createElement('div');
    box.dataset.downloaderNotice = '';
    box.style.cssText = 'position:fixed;z-index:2147483647;display:flex;gap:10px;align-items:center;' +
        'padding:8px 12px;max-width:min(320px,calc(100vw - 20px));box-sizing:border-box;border-radius:10px;' +
        'background:#202124;color:white;box-shadow:0 2px 10px #0004;font:14px/1.4 system-ui;text-align:start;pointer-events:none';
    const label = document.createElement('span');
    label.setAttribute('role', 'status');
    label.setAttribute('aria-live', 'polite');
    label.setAttribute('aria-atomic', 'true');
    box.append(label);
    const place = () => {
        const r = button.getBoundingClientRect();
        const x = Math.min(innerWidth - box.offsetWidth - 10, r.left + r.width / 2 - box.offsetWidth / 2);
        const y = r.top > box.offsetHeight + 14 ? r.top - box.offsetHeight - 8 : r.bottom + 8;
        box.style.left = Math.max(10, x) + 'px';
        box.style.top = Math.max(8, Math.min(innerHeight - box.offsetHeight - 8, y)) + 'px';
    };
    const update = (text: string) => {
        label.textContent = text;
        place();
    };
    const escape = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && (event.target === button || event.target === cancel) && cancel.isConnected) {
            event.stopPropagation();
            event.preventDefault();
            cancel.click();
        }
    };
    const close = () => {
        if (active.has(button) && zip) controller.abort();
        document.removeEventListener('keydown', escape, true);
        box.remove();
        window.removeEventListener('scroll', place, true);
        window.removeEventListener('resize', place);
        if (notices.get(button) === close) notices.delete(button);
    };
    notices.set(button, close);
    const cancel = document.createElement('button');
    if (zip) {
        cancel.type = 'button';
        cancel.textContent = 'Cancel';
        cancel.setAttribute('aria-label', 'Cancel ZIP');
        cancel.style.cssText = 'pointer-events:auto;background:transparent;border:0;color:#99ddff;cursor:pointer;padding:4px;font:inherit;text-decoration:underline';
        cancel.onclick = () => {
            controller.abort();
            button.focus({ preventScroll:true });
            cancel.remove();
            update('Cancelling ZIP…');
        };
        box.append(cancel);
        document.addEventListener('keydown', escape, true);
        progress.set(button, { signal: controller.signal, update });
    }
    document.body.append(box);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    if (button instanceof HTMLButtonElement) {
        button.setAttribute('aria-busy', 'true');
        button.setAttribute('aria-disabled', 'true');
        button.style.opacity = '0.65';
    }
    update(zip ? 'Preparing ZIP…' : tab ? 'Opening media…' : 'Preparing download…');
    let delay = 2000;
    try {
        const reduced = await run();
        cancel.remove();
        const result = tab ? 'Opening in a new tab' : zip ? 'ZIP download started' : 'Download started';
        if (reduced === true) delay = 5500;
        update(reduced === true ? result + ' · Lower resolution used' : result);
    } catch (error) {
        cancel.remove();
        if (controller.signal.aborted) update('ZIP cancelled');
        else {
            delay = 9000;
            if (!retried && error instanceof RetryableError && button.isConnected) {
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.dataset.downloaderRetry = 'true';
                retry.textContent = 'Retry';
                retry.style.cssText = 'pointer-events:auto;background:transparent;border:0;color:#99ddff;cursor:pointer;padding:4px;font:inherit;text-decoration:underline';
                const resume = () => {
                    if (!button.isConnected || !box.isConnected) return;
                    close();
                    void runAction(button, run, archive, true);
                };
                retries.set(retry, resume);
                retry.onclick = event => {
                    event.stopPropagation();
                    if (event.isTrusted) resume();
                };
                box.append(retry);
                delay = 20000;
            }
            box.dataset.error = 'true';
            update(error instanceof MediaError ? error.message : 'Could not find this media. Open the post and try again.');
        }
    } finally {
        document.removeEventListener('keydown', escape, true);
        active.delete(button);
        retrying.delete(button);
        progress.delete(button);
        if (button instanceof HTMLButtonElement) {
            button.removeAttribute('aria-disabled');
            button.removeAttribute('aria-busy');
            button.style.removeProperty('opacity');
        }
        const expire = () => {
            if (box.contains(document.activeElement)) window.setTimeout(expire, 2000);
            else close();
        };
        window.setTimeout(expire, delay);
    }
}
