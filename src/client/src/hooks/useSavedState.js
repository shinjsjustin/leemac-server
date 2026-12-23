import { useState, useEffect, useCallback } from 'react';

const getSaved = (storageKey) => {
    try { return JSON.parse(sessionStorage.getItem(storageKey)) || {}; } catch { return {}; }
};

// State that survives navigation via sessionStorage[storageKey]. `defaults` names the keys and their types.
const useSavedState = (storageKey, defaults) => {
    const [values, setValues] = useState(() => {
        const saved = getSaved(storageKey);
        return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) =>
            [key, typeof saved[key] === typeof fallback ? saved[key] : fallback]
        ));
    });

    useEffect(() => {
        sessionStorage.setItem(storageKey, JSON.stringify(values));
    }, [storageKey, values]);

    const update = useCallback((partial) => setValues(prev => ({ ...prev, ...partial })), []);

    return [values, update];
};

export default useSavedState;
