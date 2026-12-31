import React, { act } from 'react';
import { render } from '../../testUtils/render';
import AddPart from './AddPart';
import { apiFetch } from '../../api/apiFetch';

jest.mock('../../api/apiFetch', () => ({ apiFetch: jest.fn() }));
jest.mock('jwt-decode', () => ({ jwtDecode: () => ({ access: 2 }) }));
jest.mock('../AdminLayout/AdminLayout', () => ({ children }) => <>{children}</>);

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PART = {
  id: 1,
  number: 'A1',
  description: 'Bracket',
  history: [
    { price: 7.5, quantity: 12, rev: 'C', details: 'deburr', material: '6061', finish: 'anodize', job_number: '100', created_at: '2024-01-01' },
  ],
};

beforeEach(() => {
  localStorage.setItem('token', 'x');
  apiFetch.mockResolvedValue({ ok: true, status: 200, json: async () => [PART] });
});

test('picking a history entry leaves Material and Finish blank but fills the rest', async () => {
  let view;
  await act(async () => { view = render(<AddPart jobId={1} />); });
  const c = view.container;
  const input = (placeholder) => c.querySelector(`[placeholder="${placeholder}"]`);
  const click = async (el) => act(async () => { el.click(); });

  const search = input('Search by part number or description...');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'A1');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click([...c.querySelectorAll('button')].find((b) => b.textContent === 'Search'));
  await click([...c.querySelectorAll('strong')].find((d) => d.textContent === 'A1'));
  await click([...c.querySelectorAll('strong')].find((d) => d.textContent === 'Job:'));

  expect(input('Unit Price').value).toBe('7.5');
  expect(input('Quantity').value).toBe('12');
  expect(input('Revision').value).toBe('C');
  expect(input('Details').value).toBe('deburr');
  expect(input('Material').value).toBe('');
  expect(input('Finish').value).toBe('');
  view.unmount();
});

const reply = (status, body = {}) => ({ status, ok: status < 400, json: async () => body });
const setValue = (el, value) => act(async () => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});

test('a refused file is named with its reason, the rest are sent and the part still joins the job', async () => {
  const events = [];
  window.alert = jest.fn((text) => events.push(`alert ${text}`));
  apiFetch.mockImplementation(async (url, options) => {
    if (url === '/internal/part/newpart') return reply(201, { id: 5, existing: false });
    if (url === '/internal/part/uploadblob?id=5') {
      const { name } = options.body.get('files');
      events.push(`upload ${name}`);
      return name === 'b.exe' ? reply(400, { error: 'File type .exe is not allowed' }) : reply(201, { id: 1 });
    }
    events.push(url);
    return reply(200);
  });
  let view;
  await act(async () => { view = render(<AddPart jobId={1} onPartAdded={() => events.push('added')} />); });
  const c = view.container;
  const input = (placeholder) => c.querySelector(`[placeholder="${placeholder}"]`);
  await setValue(input('Part Number'), 'B2');
  await setValue(input('Description'), 'Plate');
  await setValue(input('Unit Price'), '3');
  await setValue(input('Quantity'), '2');
  const picker = c.querySelector('input[type="file"]');
  await act(async () => {
    Object.defineProperty(picker, 'files', { value: ['a.pdf', 'b.exe', 'c.pdf'].map((n) => new File(['x'], n)), configurable: true });
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => { c.querySelector('button[type="submit"]').click(); });

  expect(events).toEqual([
    'upload a.pdf',
    'upload b.exe',
    'upload c.pdf',
    expect.stringContaining('b.exe: File type .exe is not allowed'),
    '/internal/job/jobpartjoin',
    'added',
  ]);
  expect(events[3]).toContain('part page');
  view.unmount();
});
