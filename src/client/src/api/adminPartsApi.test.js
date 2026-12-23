import contracts from './contracts/adminPartsApi.json';
import { listParts } from './adminPartsApi';

const respond = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const GENERIC = { kind: 'error', message: 'Something went wrong. Please try again.' };

beforeEach(() => {
  localStorage.clear();
  global.fetch = jest.fn();
});

test.each(contracts.listParts.map((entry) => [entry.path, entry]))('sends %s', async (_path, entry) => {
  global.fetch.mockResolvedValue(respond(200, { parts: [] }));
  const result = await listParts(...entry.args);
  const [url, init] = global.fetch.mock.calls[0];
  expect(url.endsWith(entry.path)).toBe(true);
  expect(init.method).toBe(entry.method);
  expect(init.body).toBeUndefined();
  expect(result).toEqual({ ok: true, data: { parts: [] } });
});

test('leaves unset and empty values out of the query', async () => {
  global.fetch.mockResolvedValue(respond(200, {}));
  await listParts({ number: '', description: undefined, beforeId: null });
  expect(global.fetch.mock.calls[0][0].endsWith('/internal/part/getparts')).toBe(true);
});

test('a 400 carries the server error text as invalid', async () => {
  global.fetch.mockResolvedValue(respond(400, { error: 'Invalid limit' }));
  expect(await listParts({ limit: 0 })).toEqual({
    ok: false,
    error: { kind: 'invalid', message: 'Invalid limit' },
  });
});

test.each([
  ['a 500', () => Promise.resolve(respond(500, { error: 'secret' }))],
  ['a network failure', () => Promise.reject(new TypeError('offline'))],
  ['an unreadable 200', () => Promise.resolve({ ...respond(200), json: async () => { throw new Error('bad'); } })],
  ['an unreadable 400', () => Promise.resolve({ ...respond(400), json: async () => { throw new Error('bad'); } })],
])('%s gives a generic message without throwing', async (_name, reply) => {
  global.fetch.mockImplementation(reply);
  const result = await listParts({});
  expect(result.ok).toBe(false);
  expect(result.error.message).toBe(GENERIC.message);
});
