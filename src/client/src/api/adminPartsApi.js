import { apiFetch } from './apiFetch';

const GENERIC_MESSAGE = 'Something went wrong. Please try again.';

const failure = (kind, message) => ({ ok: false, error: { kind, message } });

const isSet = (value) => value !== undefined && value !== null && value !== '';

export async function listParts({ number, description, limit, beforeId, inList, notInList }) {
  const query = Object.entries({ number, description, limit, beforeId, inList, notInList })
    .filter(([, value]) => isSet(value))
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&');
  try {
    const response = await apiFetch(`/internal/part/getparts${query && `?${query}`}`);
    if (response.ok) return { ok: true, data: await response.json() };
    if (response.status !== 400) return failure('error', GENERIC_MESSAGE);
    const body = await response.json();
    return failure('invalid', body?.error || GENERIC_MESSAGE);
  } catch {
    return failure('error', GENERIC_MESSAGE);
  }
}

export async function deletePart(id) {
  try {
    const response = await apiFetch(`/internal/part/deletepart?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (response.ok) return { ok: true, data: await response.json() };
    if (response.status !== 409) return failure('error', GENERIC_MESSAGE);
    const body = await response.json();
    return failure('conflict', body?.error || GENERIC_MESSAGE);
  } catch {
    return failure('error', GENERIC_MESSAGE);
  }
}
