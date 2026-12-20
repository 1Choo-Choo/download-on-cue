import { handleThreadsPost } from './post';

function findContainerNode(target: HTMLButtonElement) {
    let node = target.parentElement;
    while (node && node.getAttribute('data-pressable-container') !== 'true') {
        node = node.parentElement;
    }
    return node;
}

export function handleThreadsButton(target: HTMLButtonElement) {
    const action = target.className.includes('download-btn') ? 'download' : 'open';
    const container = findContainerNode(target);

    if (container instanceof HTMLDivElement) {
        return handleThreadsPost(container, action);
    }
    throw new Error('Threads post unavailable');
}

