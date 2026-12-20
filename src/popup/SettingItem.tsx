import React from 'react';

interface SettingProps {
    id: string;
    label: string;
    hint?: string;
    value: boolean;
    save: (next: boolean) => Promise<boolean>;
}

// Keep the native checkbox in the tab order and make the whole row clickable.
export default function SettingItem({ id, label, hint, value, save }: SettingProps) {
    return (
        <div className="setting">
            <label htmlFor={id}>
                <span>{label}{hint && <span className="hint" id={id + '-hint'}>{hint}</span>}</span>
                <input
                    type="checkbox"
                    id={id}
                    checked={value}
                    onChange={async event => {
                        const control = event.currentTarget;
                        const focused = control === document.activeElement;
                        const next = control.checked;
                        control.disabled = true;
                        try {
                            if (!await save(next)) control.checked = value;
                        } finally {
                            control.disabled = false;
                            if (focused && document.activeElement === document.body) control.focus({ preventScroll: true });
                        }
                    }}
                />
            </label>
        </div>
    );
}
