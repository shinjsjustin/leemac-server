import { useState } from 'react';
import useSavedState from './useSavedState';

// Part-list search state that survives navigation via sessionStorage[storageKey].
const useSavedSearch = (storageKey) => {
    const [{ number, description }, update] = useSavedState(storageKey, { number: '', description: '' });
    const [searchNum, setSearchNum] = useState(number);
    const [searchDesc, setSearchDesc] = useState(description);

    const applyNumber = () => update({ number: searchNum });
    const applyDescription = () => update({ description: searchDesc });
    const clear = () => {
        update({ number: '', description: '' });
        setSearchNum('');
        setSearchDesc('');
    };

    return {
        number, description, searchNum, setSearchNum, searchDesc, setSearchDesc,
        applyNumber, applyDescription, clear,
    };
};

export default useSavedSearch;
