import React, { act } from 'react';
import { render } from '../../testUtils/render';
import AddPart from './AddPart';
import { apiFetch } from '../../api/apiFetch';
import contract from '../../api/contracts/jobPartJoin.json';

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
    '/internal/job/jobpartjoin',
    'upload a.pdf',
    'upload b.exe',
    'upload c.pdf',
    expect.stringContaining('b.exe: File type .exe is not allowed'),
    'added',
  ]);
  expect(events[4]).toContain('part page');
  view.unmount();
});

const REFUSAL = {
  error: 'Part A-3 belongs to Acme. Use a different number or join anyway.',
  code: 'part_belongs_to_other_company',
  lines: [{ index: 0, part_number: 'A-3', part_id: 3, companies: ['Acme'] }],
};

// A filled form over a fake server. Each test queues the newpart and join replies it needs.
const openForm = async ({ parts = [], joins = [] } = {}) => {
  const calls = { uploads: [], joins: [], added: jest.fn() };
  const newParts = [...parts];
  apiFetch.mockImplementation(async (url, options) => {
    if (url === '/internal/part/newpart') return newParts.shift() || reply(200, { id: 3, existing: true });
    if (url === '/internal/part/uploadblob?id=3') {
      calls.uploads.push(options.body.get('files').name);
      return reply(201, { id: 1 });
    }
    if (url === contract.join.path) {
      calls.joins.push({ method: options.method, path: url, body: options.body });
      return joins.shift() || reply(201, { id: 20 });
    }
    return reply(200, [PART]);
  });
  let view;
  await act(async () => { view = render(<AddPart jobId={1} onPartAdded={calls.added} />); });
  const c = view.container;
  const input = (placeholder) => c.querySelector(`[placeholder="${placeholder}"]`);
  const button = (text) => [...c.querySelectorAll('button')].find((b) => b.textContent === text);
  const press = (text) => act(async () => { button(text).click(); });
  await setValue(input('Part Number'), 'A-3');
  await setValue(input('Description'), 'Plate');
  await setValue(input('Unit Price'), '3');
  await setValue(input('Quantity'), '2');
  const picker = c.querySelector('input[type="file"]');
  await act(async () => {
    Object.defineProperty(picker, 'files', { value: [new File(['x'], 'a.pdf')], configurable: true });
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return { view, c, calls, input, button, press };
};

const expectKept = ({ c, calls, input }) => {
  expect(['Part Number', 'Description', 'Unit Price', 'Quantity'].map((p) => input(p).value)).toEqual(['A-3', 'Plate', '3', '2']);
  expect(c.textContent).toContain('a.pdf');
  expect(calls.uploads).toEqual([]);
  expect(calls.added).not.toHaveBeenCalled();
};

test('a part of another company keeps the form, uploads nothing and offers both choices', async () => {
  const form = await openForm({ joins: [reply(409, REFUSAL)] });
  await form.press('Add Part');

  expect(form.calls.joins).toEqual([contract.join]);
  expectKept(form);
  expect(form.c.textContent).toContain('belongs to Acme');
  expect(form.button('Use a new number')).toBeDefined();
  expect(form.button('Join anyway')).toBeDefined();
  form.view.unmount();
});

test('Join anyway joins with the flag, then uploads, reports the part and resets', async () => {
  const form = await openForm({ parts: [reply(200, { id: 3, existing: true })], joins: [reply(409, REFUSAL)] });
  await form.press('Add Part');
  await form.press('Join anyway');

  expect(form.calls.joins).toEqual([contract.join, contract.joinAnyway]);
  expect(form.calls.added).toHaveBeenCalledWith({ id: 3, number: 'A-3', description: 'Plate' });
  expect(form.calls.uploads).toEqual([]);
  expect(form.input('Part Number').value).toBe('');
  expect(form.button('Join anyway')).toBeUndefined();
  form.view.unmount();
});

test('a failed Join anyway keeps the choice for the next submit', async () => {
  const form = await openForm({ joins: [reply(409, REFUSAL), reply(500, { error: 'link down' })] });
  await form.press('Add Part');
  await form.press('Join anyway');
  expect(form.c.textContent).toContain('link down');
  await form.press('Add Part');

  expect(form.calls.joins[2]).toEqual(contract.joinAnyway);
  form.view.unmount();
});

test('changing the number clears the warning and sends no flag', async () => {
  const form = await openForm({ joins: [reply(409, REFUSAL), reply(500, { error: 'link down' })] });
  await form.press('Add Part');
  await form.press('Join anyway');
  await setValue(form.input('Part Number'), 'A-4');

  expect(form.button('Join anyway')).toBeUndefined();
  await form.press('Add Part');
  expect(form.calls.joins[2]).toEqual(contract.join);
  form.view.unmount();
});

test('Clear drops the warning', async () => {
  const form = await openForm({ joins: [reply(409, REFUSAL)] });
  await form.press('Add Part');
  await form.press('Clear');

  expect(form.button('Join anyway')).toBeUndefined();
  form.view.unmount();
});

test('picking another part drops the warning', async () => {
  const form = await openForm({ joins: [reply(409, REFUSAL)] });
  await form.press('Add Part');
  await setValue(form.input('Search by part number or description...'), 'A1');
  await form.press('Search');
  await act(async () => { [...form.c.querySelectorAll('strong')].find((d) => d.textContent === 'A1').click(); });

  expect(form.input('Part Number').value).toBe('A1');
  expect(form.button('Join anyway')).toBeUndefined();
  form.view.unmount();
});

test('Use a new number focuses the number field', async () => {
  const form = await openForm({ joins: [reply(409, REFUSAL)] });
  await form.press('Add Part');
  await form.press('Use a new number');

  expect(document.activeElement).toBe(form.input('Part Number'));
  expect(form.calls.joins).toHaveLength(1);
  form.view.unmount();
});

test.each([
  ['the join', { joins: [reply(500, { error: 'Server error when linking part to job' })] }, 'Server error when linking part to job'],
  ['newpart', { parts: [reply(409, { error: 'Server error when creating new part' })] }, 'Server error when creating new part'],
  ['a join without JSON', { joins: [{ status: 502, ok: false, json: async () => { throw new SyntaxError('html'); } }] }, 'The part was not added.'],
])('a failure of %s shows its error and keeps the form', async (name, replies, message) => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const form = await openForm(replies);
  await form.press('Add Part');

  expectKept(form);
  expect(form.c.textContent).toContain(message);
  expect(form.button('Join anyway')).toBeUndefined();
  console.error.mockRestore();
  form.view.unmount();
});

test('a retry uploads the files of the part this form just created', async () => {
  const form = await openForm({
    parts: [reply(201, { id: 3, existing: false }), reply(200, { id: 3, existing: true })],
    joins: [reply(500, { error: 'link down' })],
  });
  await form.press('Add Part');
  expect(form.calls.uploads).toEqual([]);
  await form.press('Add Part');

  expect(form.calls.uploads).toEqual(['a.pdf']);
  expect(form.c.textContent).not.toContain('link down');
  form.view.unmount();
});
