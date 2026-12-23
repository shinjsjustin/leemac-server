import React, { act } from 'react';
import { render } from '../../testUtils/render';
import PartList from './PartList';
import { apiFetch } from '../../api/apiFetch';
import { listLists } from '../../api/adminPartListsApi';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));
jest.mock('../AdminLayout/AdminLayout', () => ({ children }) => <>{children}</>);
jest.mock('../../api/apiFetch', () => ({ apiFetch: jest.fn() }));
jest.mock('../../api/adminPartListsApi', () => ({ listLists: jest.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PARTS = [
  { id: 2, number: 'A1', description: 'one', drawing_count: 0, latest_drawing: null },
  { id: 1, number: 'B2', description: 'two', drawing_count: 0, latest_drawing: null },
];
const MANY = [5, 4, 3, 2, 1].map((id) => ({ id, number: `P${id}`, description: 'x', drawing_count: 0, latest_drawing: null }));

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
// Serves `all` newest first, two at a time, after the beforeId cursor.
const serve = (all) => async (path) => {
  const before = Number(new URLSearchParams(path.split('?')[1]).get('beforeId')) || Infinity;
  const rest = all.filter((part) => part.id < before);
  return reply({ parts: rest.slice(0, 2), pagination: { hasMore: rest.length > 2 } });
};

let observers;
class FakeObserver {
  constructor(callback) { this.callback = callback; this.isLive = true; observers.push(this); }
  observe() {}
  disconnect() { this.isLive = false; }
}

beforeEach(() => {
  observers = [];
  window.IntersectionObserver = FakeObserver;
  mockNavigate.mockClear();
  sessionStorage.clear();
  apiFetch.mockImplementation(serve(PARTS));
  listLists.mockResolvedValue({ ok: true, data: [] });
});
afterEach(() => { delete window.IntersectionObserver; });

const mount = async () => {
  let view;
  await act(async () => { view = render(<PartList />); });
  return view;
};
const reachBottom = (isIntersecting = true) => act(async () => {
  observers.filter((o) => o.isLive).forEach((o) => o.callback([{ isIntersecting }]));
});
const cards = (view) => [...view.container.querySelectorAll('.part-card:not(.part-card--skeleton)')];
const numbers = (view) => cards(view).map((card) => card.querySelector('.part-card-number').textContent);
const skeletons = (view) => view.container.querySelectorAll('.part-card--skeleton').length;
const textButton = (view, text) => [...view.container.querySelectorAll('button')].find((b) => b.textContent === text);

test('fetches with the saved search and fills the number input', async () => {
  sessionStorage.setItem('adminPartListSearch', JSON.stringify({ number: 'A1' }));
  const view = await mount();
  expect(apiFetch).toHaveBeenCalledWith('/internal/part/getparts?number=A1&limit=40');
  expect(view.container.querySelector('input[placeholder="NUMBER SEARCH"]').value).toBe('A1');
  view.unmount();
});

test('shows one grid of cards linking to each part, with no list extras', async () => {
  const view = await mount();
  expect(view.container.querySelectorAll('.part-cards')).toHaveLength(1);
  expect(numbers(view)).toEqual(['A1', 'B2']);
  expect(cards(view).map((card) => card.querySelector('a').getAttribute('href'))).toEqual(['/part/2', '/part/1']);
  expect(view.container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  expect(view.container.textContent).not.toContain('Other parts');
  view.unmount();
});

test('search controls are unchanged', async () => {
  const view = await mount();
  const c = view.container;
  expect(c.querySelectorAll('input.search-input').length).toBe(2);
  expect([...c.querySelectorAll('.search-container button')].map((b) => b.className)).toEqual([
    'search-button',
    'search-button',
  ]);
  view.unmount();
});

test('reaching the bottom loads the next page behind skeletons until the end message', async () => {
  apiFetch.mockImplementation(serve(MANY));
  const view = await mount();
  expect(numbers(view)).toEqual(['P5', 'P4']);
  await reachBottom(false);
  expect(apiFetch).toHaveBeenCalledTimes(1);

  let release;
  apiFetch.mockImplementationOnce((path) => new Promise((resolve) => { release = () => resolve(serve(MANY)(path)); }));
  await reachBottom();
  expect(skeletons(view)).toBeGreaterThan(0);
  expect(numbers(view)).toEqual(['P5', 'P4']);
  await reachBottom();
  expect(apiFetch).toHaveBeenCalledTimes(2);
  await act(async () => { release(); });
  expect(skeletons(view)).toBe(0);
  expect(numbers(view)).toEqual(['P5', 'P4', 'P3', 'P2']);
  expect(view.container.textContent).not.toContain('No more parts');

  await reachBottom();
  expect(numbers(view)).toEqual(['P5', 'P4', 'P3', 'P2', 'P1']);
  expect(view.container.textContent).toContain('No more parts');
  await reachBottom();
  expect(apiFetch).toHaveBeenCalledTimes(3);
  view.unmount();
});

test('a failed page shows an error, stops scrolling, and Retry loads it', async () => {
  apiFetch.mockImplementation(serve(MANY));
  const view = await mount();
  apiFetch.mockImplementationOnce(async () => reply({}, 500));
  await reachBottom();
  expect(view.container.querySelector('[role="alert"]').textContent).toContain('Something went wrong');
  expect(skeletons(view)).toBe(0);
  await reachBottom();
  expect(apiFetch).toHaveBeenCalledTimes(2);
  await act(async () => { textButton(view, 'Retry').click(); });
  expect(view.container.querySelector('[role="alert"]')).toBeNull();
  expect(numbers(view)).toEqual(['P5', 'P4', 'P3', 'P2']);
  view.unmount();
});

test('an empty search says no parts were found', async () => {
  apiFetch.mockImplementation(serve([]));
  const view = await mount();
  expect(view.container.textContent).toContain('No parts found');
  expect(view.container.textContent).not.toContain('No more parts');
  view.unmount();
});

describe('Add Part access', () => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
  const setToken = (access) =>
    localStorage.setItem(
      'token',
      `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'admin', access, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
    );
  const addPartButton = (view) =>
    [...view.container.querySelectorAll('button')].find((b) => b.textContent === 'Add Part');

  afterEach(() => localStorage.clear());

  test('level 2 token gets no Add Part button', async () => {
    setToken(2);
    let view;
    await act(async () => {
      view = render(<PartList />);
    });
    expect(addPartButton(view)).toBeUndefined();
    view.unmount();
  });

  test('level 3 token Add Part click navigates to /add-part', async () => {
    setToken(3);
    let view;
    await act(async () => {
      view = render(<PartList />);
    });
    act(() => addPartButton(view).click());
    expect(mockNavigate).toHaveBeenCalledWith('/add-part');
    view.unmount();
  });
});
