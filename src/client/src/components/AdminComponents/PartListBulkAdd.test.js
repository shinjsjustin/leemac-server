import React, { act, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { render } from '../../testUtils/render';
import PartList from './PartList';
import { apiFetch } from '../../api/apiFetch';
import { listLists, addPartsToList, getSharing } from '../../api/adminPartListsApi';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));
jest.mock('../AdminLayout/AdminLayout', () => ({ children }) => <>{children}</>);
jest.mock('../../api/apiFetch', () => ({ apiFetch: jest.fn() }));
jest.mock('../../api/adminPartListsApi', () => ({ listLists: jest.fn(), addPartsToList: jest.fn(), getSharing: jest.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PARTS = [
  { id: 1, number: 'A1', description: 'one', drawing_count: 0, latest_drawing: null },
  { id: 2, number: 'B2', description: 'two', drawing_count: 0, latest_drawing: null },
  { id: 3, number: 'C3', description: 'three', drawing_count: 0, latest_drawing: null },
];
const LISTS = [
  { id: 10, name: 'Brackets', part_ids: [1] },
  { id: 11, name: 'Gears', part_ids: [] },
];

// Serves every part in one page, split by the membership the server would see.
const serve = async (path) => {
  const params = new URLSearchParams(path.split('?')[1]);
  const members = (name) => LISTS.find((list) => list.id === Number(params.get(name))).part_ids;
  const parts = PARTS
    .filter((part) => !params.has('inList') || members('inList').includes(part.id))
    .filter((part) => !params.has('notInList') || !members('notInList').includes(part.id));
  return { ok: true, status: 200, json: async () => ({ parts, pagination: { hasMore: false } }) };
};
class FakeObserver {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  sessionStorage.clear();
  window.IntersectionObserver = FakeObserver;
  apiFetch.mockImplementation(serve);
  listLists.mockReset().mockResolvedValue({ ok: true, data: LISTS });
  getSharing.mockReset().mockResolvedValue({ ok: true, data: { enabled: false, token: null, members: [], parts: [] } });
  addPartsToList.mockReset();
});

let visited;
function Visits() {
  const location = useLocation();
  useEffect(() => { visited.push(location.pathname); }, [location]);
  return null;
}

const mount = async () => {
  let view;
  visited = [];
  await act(async () => { view = render(<><PartList /><Visits /></>); });
  await act(async () => {
    [...view.container.querySelectorAll('button')].find((b) => b.textContent === 'Lists' && !b.closest('.part-card')).click();
  });
  return view;
};
const click = (el) => act(async () => { el.click(); });
const pick = (view, name) => click(
  [...view.container.querySelectorAll('.part-lists-rail button')].find((b) => b.textContent.startsWith(name)),
);
const box = (view, number) => view.container.querySelector(`input[aria-label="Add ${number}"]`);
const confirmButton = (view) => view.container.querySelector('.part-lists-confirm button');
const numbers = (view) =>
  [...view.container.querySelectorAll('.part-card:not(.part-card--skeleton) .part-card-number')].map((el) => el.textContent);
const boxes = (view) => view.container.querySelectorAll('.part-card input[type="checkbox"]');

test('only Other parts cards get a checkbox when a list is picked', async () => {
  const view = await mount();
  expect(boxes(view)).toHaveLength(0);
  await pick(view, 'Brackets');
  expect(box(view, 'A1')).toBeNull();
  expect([...boxes(view)].map((b) => b.getAttribute('aria-label'))).toEqual(['Add C3', 'Add B2']);
  view.unmount();
});

test('ticking a checkbox never navigates, and the confirm button counts ticks', async () => {
  const view = await mount();
  await pick(view, 'Brackets');
  expect(view.container.querySelector('.part-lists-confirm')).toBeNull();
  await click(box(view, 'B2'));
  expect(visited).toEqual(['/']);
  expect(confirmButton(view).textContent).toBe('Add 1 parts to Brackets');
  await click(box(view, 'C3'));
  expect(visited).toEqual(['/']);
  expect(confirmButton(view).textContent).toBe('Add 2 parts to Brackets');
  await click(box(view, 'B2'));
  expect(confirmButton(view).textContent).toBe('Add 1 parts to Brackets');
  await click(box(view, 'C3'));
  expect(view.container.querySelector('.part-lists-confirm')).toBeNull();
  view.unmount();
});

test('clicking add sends the ticked ids once, disables while pending, then moves them into the list', async () => {
  let resolve;
  addPartsToList.mockReturnValue(new Promise((r) => { resolve = r; }));
  const view = await mount();
  await pick(view, 'Brackets');
  await click(box(view, 'B2'));
  await click(box(view, 'C3'));
  await click(confirmButton(view));
  expect(addPartsToList).toHaveBeenCalledTimes(1);
  expect(addPartsToList).toHaveBeenCalledWith(10, [2, 3]);
  expect(confirmButton(view).disabled).toBe(true);
  await click(confirmButton(view));
  expect(addPartsToList).toHaveBeenCalledTimes(1);
  await act(async () => { resolve({ ok: true, data: { id: 10, name: 'Brackets', part_ids: [1, 2, 3] } }); });
  expect(numbers(view)).toEqual(['C3', 'B2', 'A1']);
  expect(boxes(view)).toHaveLength(0);
  expect(view.container.querySelector('.part-lists-confirm')).toBeNull();
  expect(view.container.querySelector('.part-lists-rail').textContent).toContain('Brackets3 parts');
  view.unmount();
});

test('a failure shows the message and keeps the ticks; the next success clears the message', async () => {
  addPartsToList.mockResolvedValueOnce({ ok: false, error: { kind: 'error', message: 'Server said no' } });
  const view = await mount();
  await pick(view, 'Brackets');
  await click(box(view, 'B2'));
  await click(confirmButton(view));
  expect(view.container.querySelector('.part-lists-confirm [role="alert"]').textContent).toBe('Server said no');
  expect(box(view, 'B2').checked).toBe(true);
  expect(confirmButton(view).disabled).toBe(false);
  addPartsToList.mockResolvedValueOnce({ ok: true, data: { id: 10, name: 'Brackets', part_ids: [1, 2] } });
  await click(confirmButton(view));
  expect(view.container.querySelector('[role="alert"]')).toBeNull();
  expect(box(view, 'B2')).toBeNull();
  view.unmount();
});

test.each([
  ['another list', 'Gears'],
  ['All parts', 'All parts'],
])('picking %s clears the ticks', async (_n, target) => {
  const view = await mount();
  await pick(view, 'Brackets');
  await click(box(view, 'B2'));
  await pick(view, target);
  await pick(view, 'Brackets');
  expect(box(view, 'B2').checked).toBe(false);
  expect(view.container.querySelector('.part-lists-confirm')).toBeNull();
  view.unmount();
});

test('All parts has no checkboxes', async () => {
  const view = await mount();
  await pick(view, 'Brackets');
  await pick(view, 'All parts');
  expect(boxes(view)).toHaveLength(0);
  view.unmount();
});

test('ticks survive loading more pages, and an added part moves into the list', async () => {
  let reachBottom;
  window.IntersectionObserver = class {
    constructor(callback) { reachBottom = () => act(async () => { callback([{ isIntersecting: true }]); }); }
    observe() {}
    disconnect() {}
  };
  // The Other parts section arrives one part per page.
  apiFetch.mockImplementation(async (path) => {
    const params = new URLSearchParams(path.split('?')[1]);
    if (!params.has('notInList')) return serve(path);
    const before = Number(params.get('beforeId')) || Infinity;
    const rest = [PARTS[2], PARTS[1]].filter((part) => part.id < before);
    return { ok: true, status: 200, json: async () => ({ parts: rest.slice(0, 1), pagination: { hasMore: rest.length > 1 } }) };
  });
  addPartsToList.mockResolvedValue({ ok: true, data: { id: 10, name: 'Brackets', part_ids: [1, 3] } });
  const view = await mount();
  await pick(view, 'Brackets');
  expect(numbers(view)).toEqual(['A1', 'C3']);
  await click(box(view, 'C3'));
  await reachBottom();
  expect(numbers(view)).toEqual(['A1', 'C3', 'B2']);
  expect(box(view, 'C3').checked).toBe(true);
  await click(confirmButton(view));
  expect(addPartsToList).toHaveBeenCalledWith(10, [3]);
  expect(numbers(view)).toEqual(['C3', 'A1', 'B2']);
  expect(box(view, 'C3')).toBeNull();
  view.unmount();
});
