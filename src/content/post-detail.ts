import { runPost } from './selection';

export function postDetailOnClicked(target: HTMLButtonElement, container: HTMLElement) {
    return runPost(target, container);
}
