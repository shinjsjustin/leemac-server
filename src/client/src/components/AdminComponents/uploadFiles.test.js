import React, { act } from 'react';
import { render } from '../../testUtils/render';
import { uploadFiles, uploadEach } from './uploadFiles';
import Part from './Part';
import { apiFetch } from '../../api/apiFetch';

jest.mock('../../api/apiFetch', () => ({ apiFetch: jest.fn() }));
jest.mock('jwt-decode', () => ({ jwtDecode: () => ({ access: 3 }) }));
jest.mock('../AdminLayout/AdminLayout', () => ({ children }) => <>{children}</>);
jest.mock('../PdfImage', () => ({ PdfPageStack: () => null }));
jest.mock('../ClientComponents/QcDrawing', () => () => null);
jest.mock('./AdminQcPhotos', () => ({ __esModule: true, default: () => null, cardId: () => '' }));
jest.mock('../../api/qcAdminApi', () => ({ getAdminPartQc: async () => ({ ok: false }) }));
jest.mock('../../api/shareLinksApi', () => ({ listShareCompanies: async () => ({ ok: false }) }));
jest.mock('./Emails', () => () => null);
jest.mock('./PartMessages', () => () => null);
jest.mock('./ProcessSteps', () => () => null);

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const reply = (status, body = {}) => ({ status, ok: status < 400, json: async () => body });
const htmlReply = (status) => ({ status, ok: false, json: async () => { throw new SyntaxError('Unexpected token <'); } });
const file = (name) => new File(['x'], name);
const sentNames = () => apiFetch.mock.calls
  .filter((c) => c[0].startsWith('/internal/part/uploadblob'))
  .map((c) => c[1].body.getAll('files').map((f) => f.name));

beforeEach(() => {
  window.alert = jest.fn();
  localStorage.setItem('token', 'x');
});
afterEach(() => { localStorage.clear(); document.body.innerHTML = ''; });

test('posts every file in one FormData', async () => {
  apiFetch.mockResolvedValue(reply(201, { id: 1 }));
  const files = [file('a.pdf'), file('b.pdf')];
  expect(await uploadFiles('/up?id=1', files)).toEqual({ ok: true, message: '' });
  expect(apiFetch).toHaveBeenCalledTimes(1);
  const [path, options] = apiFetch.mock.calls[0];
  expect([path, options.method]).toEqual(['/up?id=1', 'POST']);
  expect(options.body.getAll('files')).toEqual(files);
});

test.each([
  ['the server reason', () => reply(400, { error: 'File type .exe is not allowed' }), 'File type .exe is not allowed'],
  ['the server reason on a JSON 413', () => reply(413, { error: 'File exceeds the 20 MB limit' }), 'File exceeds the 20 MB limit'],
  ['too big on an HTML 413', () => htmlReply(413), 'too big for the server'],
  ['upload failed on an HTML 502', () => htmlReply(502), 'upload failed'],
  ['upload failed on a non-string error', () => reply(500, { error: { code: 1 } }), 'upload failed'],
])('a refusal reads as %s', async (_, response, message) => {
  apiFetch.mockResolvedValue(response());
  expect(await uploadFiles('/up', [file('a.pdf')])).toEqual({ ok: false, message });
});

test('a network error reads as upload failed', async () => {
  apiFetch.mockRejectedValue(new TypeError('Failed to fetch'));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  expect(await uploadFiles('/up', [file('a.pdf')])).toEqual({ ok: false, message: 'upload failed' });
});

test('uploadEach sends one file at a time, never stops early and returns the refused', async () => {
  const pending = [];
  apiFetch.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  const files = [file('a.pdf'), file('b.exe'), file('c.pdf')];
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const done = uploadEach('/up', files);
  await flush();
  expect(apiFetch).toHaveBeenCalledTimes(1);
  pending[0](reply(201));
  await flush();
  expect(apiFetch).toHaveBeenCalledTimes(2);
  pending[1](reply(400, { error: 'nope' }));
  await flush();
  expect(apiFetch).toHaveBeenCalledTimes(3);
  pending[2](reply(201));
  expect(await done).toEqual([{ file: files[1], message: 'nope' }]);
  expect(apiFetch.mock.calls.map((c) => c[1].body.getAll('files'))).toEqual(files.map((f) => [f]));
});

const mountPart = async (refuse) => {
  apiFetch.mockImplementation(async (url, options) => {
    if (url.startsWith('/internal/part/uploadblob')) {
      return refuse.includes(options.body.get('files').name) ? htmlReply(413) : reply(201, { id: 1 });
    }
    if (url.startsWith('/internal/part/getpart')) return reply(200, {});
    return reply(200, []);
  });
  let view;
  await act(async () => { view = render(<Part />, { path: '/part/5', route: '/part/:id' }); });
  return view.container;
};
const choose = (c, files) => act(async () => {
  const zone = [...c.querySelectorAll('div')].find((d) => d.textContent.includes('Drag and drop new files') && !d.children.length);
  const drop = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(drop, 'dataTransfer', { value: { files } });
  zone.dispatchEvent(drop);
});
const upload = (c) => act(async () => { [...c.querySelectorAll('button')].find((b) => b.textContent === 'Upload Files').click(); });

test('the part page keeps only the refused files and names each with its reason', async () => {
  const c = await mountPart(['b.pdf']);
  await choose(c, [file('a.pdf'), file('b.pdf'), file('c.pdf')]);
  await upload(c);
  expect(sentNames()).toEqual([['a.pdf'], ['b.pdf'], ['c.pdf']]);
  expect(window.alert).toHaveBeenCalledTimes(1);
  expect(window.alert.mock.calls[0][0]).toContain('b.pdf: too big for the server');
  expect(window.alert.mock.calls[0][0]).not.toContain('a.pdf');
  expect(apiFetch.mock.calls.filter((x) => x[0].startsWith('/internal/part/getblob'))).toHaveLength(2);
  await upload(c);
  expect(sentNames().slice(3)).toEqual([['b.pdf']]);
});

test('the part page empties its chosen list without an alert when every file is saved', async () => {
  const c = await mountPart([]);
  await choose(c, [file('a.pdf')]);
  await upload(c);
  expect(window.alert).not.toHaveBeenCalled();
  expect([...c.querySelectorAll('button')].some((b) => b.textContent === 'Upload Files')).toBe(false);
});
