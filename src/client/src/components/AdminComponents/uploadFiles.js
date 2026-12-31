import { apiFetch } from '../../api/apiFetch';

// nginx answers an oversized body with an HTML page, so a 413 may carry no JSON.
const refusalReason = async (response) => {
    const body = await response.json().catch(() => null);
    if (typeof body?.error === 'string') return body.error;
    return response.status === 413 ? 'too big for the server' : 'upload failed';
};

export const uploadFiles = async (path, files) => {
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    try {
        const response = await apiFetch(path, { method: 'POST', body: formData });
        if (response.ok) return { ok: true, message: '' };
        return { ok: false, message: await refusalReason(response) };
    } catch (error) {
        console.error('Error uploading file:', error);
        return { ok: false, message: 'upload failed' };
    }
};

// One request per file keeps each body under the nginx limit.
export const uploadEach = async (path, files) => {
    const refused = [];
    for (const file of files) {
        const { ok, message } = await uploadFiles(path, [file]);
        if (!ok) refused.push({ file, message });
    }
    return refused;
};

export const refusedList = (refused) => refused.map(({ file, message }) => `${file.name}: ${message}`).join('\n');
