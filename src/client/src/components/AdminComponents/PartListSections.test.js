import React, { act } from 'react';
import { render } from '../../testUtils/render';
import PartList from './PartList';
import { apiFetch } from '../../api/apiFetch';
import { listLists, getSharing } from '../../api/adminPartListsApi';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));
jest.mock('../AdminLayout/AdminLayout', () => ({ children }) => <>{children}</>);
jest.mock('../../api/apiFetch', () => ({ apiFetch: jest.fn() }));
jest.mock('../../api/adminPartListsApi', () => ({ listLists: jest.fn(), getSharing: jest.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PARTS = [
  { id: 1, number: 'A1', description: 'one', drawing_count: 0, latest_drawing: null },
  { id: 2, number: 'B2', description: 'two', drawing_count: 0, latest_drawing: null },
  { id: 3, number: 'C3', description: 'three', drawing_count: 0, latest_drawing: null },
  { id: 4, number: 'D4', description: 'four', drawing_count: 0, latest_drawing: null },
];
const LISTS = [
  { id: 10, name: 'Brackets', part_ids: [3, 1] },
  { id: 11, name: 'Empty', part_ids: [] },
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
});

const mount = async () => {
  let view;
  await act(async () => { view = render(<PartList />); });
  await act(async () => {
    [...view.container.querySelectorAll('button')].find((b) => b.textContent === 'Lists' && !b.closest('.part-card')).click();
  });
  return view;
};
const pick = (view, name) => act(async () => {
  [...view.container.querySelectorAll('.part-lists-rail button')]
    .find((b) => b.textContent.startsWith(name)).click();
});
const labels = (view) =>
  [...view.container.querySelectorAll('.part-card:not(.part-card--skeleton) .part-card-number, .part-lists-empty, .part-lists-divider')]
  .map((el) => el.textContent);
const hiddenLines = (view) => [...view.container.querySelectorAll('.part-card')]
  .map((card) => card.querySelector('.part-card-hidden')?.textContent ?? null);

test('a picked list shows its parts, an Other parts heading, then the remaining parts', async () => {
  const view = await mount();
  await pick(view, 'Brackets');
  expect(labels(view)).toEqual(['C3', 'A1', 'Other parts', 'D4', 'B2']);
  expect(view.container.querySelector('.part-lists-empty')).toBeNull();
  expect(view.container.querySelectorAll('.part-cards')).toHaveLength(2);
  view.unmount();
});

test('only the list\'s own cards name who they are hidden from', async () => {
  getSharing.mockResolvedValue({ ok: true, data: {
    enabled: true, token: 't', members: [{ company_id: 1, company_name: 'Acme' }], parts: [{ part_id: 3, hidden_from: [1] }],
  } });
  const view = await mount();
  await pick(view, 'Brackets');
  expect(hiddenLines(view)).toEqual(['Hidden from Acme', '', null, null]);
  view.unmount();
});

test('a picked list with no parts says so above the Other parts heading', async () => {
  const view = await mount();
  await pick(view, 'Empty');
  expect(labels(view)).toEqual(['No parts in this list yet', 'Other parts', 'D4', 'C3', 'B2', 'A1']);
  view.unmount();
});

test('skeletons sit in the section being loaded, and the empty message waits for the list to finish', async () => {
  const view = await mount();
  const release = [];
  apiFetch.mockImplementation((path) => new Promise((resolve) => { release.push(() => resolve(serve(path))); }));
  const sections = () => [...view.container.querySelectorAll('.part-cards')]
    .map((grid) => grid.querySelectorAll('.part-card--skeleton').length > 0);
  await pick(view, 'Empty');
  expect(sections()).toEqual([true, false]);
  expect(view.container.querySelector('.part-lists-empty')).toBeNull();
  await act(async () => { release.shift()(); });
  expect(sections()).toEqual([false, true]);
  expect(view.container.querySelector('.part-lists-empty').textContent).toBe('No parts in this list yet');
  await act(async () => { release.shift()(); });
  expect(sections()).toEqual([false, false]);
  view.unmount();
});

test('All parts shows every part with no heading or empty message', async () => {
  const view = await mount();
  await pick(view, 'Brackets');
  await pick(view, 'All parts');
  expect(labels(view)).toEqual(['D4', 'C3', 'B2', 'A1']);
  expect(view.container.querySelector('.part-lists-divider')).toBeNull();
  view.unmount();
});

test('cards in both sections link to their part and keep the Lists button', async () => {
  const view = await mount();
  await pick(view, 'Brackets');
  const cards = [...view.container.querySelectorAll('.part-card')];
  expect(cards.map((card) => card.querySelector('a').getAttribute('href')))
    .toEqual(['/part/3', '/part/1', '/part/4', '/part/2']);
  expect(cards.every((card) => [...card.querySelectorAll('button')].some((b) => b.textContent === 'Lists'))).toBe(true);
  view.unmount();
});

it('keeps the Parts page working when the sharing call fails', async () => {
  getSharing.mockResolvedValue({ ok: false, error: { message: 'boom' } });
  const view = await mount();
  await act(async () => {
    [...view.container.querySelectorAll('.portal-overview-rail button')].find((b) => b.textContent.includes('Brackets')).click();
  });
  expect(view.container.querySelector('[role="alert"]').textContent).toMatch(/Sharing details/);
  expect(view.container.querySelectorAll('.part-card').length).toBeGreaterThan(0);
});
