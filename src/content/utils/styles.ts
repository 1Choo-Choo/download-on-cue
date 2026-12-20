// Remember only properties the extension actually changed. Leave subsequent
// site edits alone and avoid retaining detached feed items.
export class PageStyles {
    private edits = new Map<HTMLElement, Map<string, { value: string; priority: string; applied: string; important: string }>>();

    set(node: HTMLElement, key: string, value: string, important = '') {
        const style = node.style;
        const current = style.getPropertyValue(key);
        const priority = style.getPropertyPriority(key);
        if (current === value && priority === important) return;
        let properties = this.edits.get(node);
        if (!properties) this.edits.set(node, properties = new Map());
        const previous = properties.get(key);
        if (previous && (current !== previous.applied || priority !== previous.important)) return;
        style.setProperty(key, value, important);
        properties.set(key, {
            value: previous?.value ?? current, priority: previous?.priority ?? priority,
            applied: style.getPropertyValue(key), important
        });
    }

    restore(node: HTMLElement, key: string) {
        const properties = this.edits.get(node);
        const edit = properties?.get(key);
        if (!edit) return;
        if (node.style.getPropertyValue(key) === edit.applied && node.style.getPropertyPriority(key) === edit.important) {
            node.style.setProperty(key, edit.value, edit.priority);
        }
        properties!.delete(key);
        if (!properties!.size) this.edits.delete(node);
    }

    clear(detachedOnly = false) {
        for (const [node, props] of this.edits) {
            if (!detachedOnly || !node.isConnected) for (const key of props.keys()) this.restore(node, key);
        }
    }
}

export const pageStyles = new PageStyles();
