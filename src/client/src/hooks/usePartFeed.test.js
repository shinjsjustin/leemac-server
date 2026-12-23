import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import usePartFeed from './usePartFeed';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let requests;
let mounted;

beforeEach(() => {
  requests = [];
  mounted = [];
  localStorage.clear();
  global.fetch = jest.fn((url) => new Promise((resolve) => {
    requests.push({ query: url.split('/internal/part/getparts')[1], resolve });
  }));
});

afterEach(() => mounted.forEach((root) => act(() => root.unmount())));

function mountHook(initialProps = {}) {
  const current = {};
  const Probe = (props) => {
    Object.assign(current, usePartFeed(props));
    return null;
  };
  const root = createRoot(document.createElement('div'));
  mounted.push(root);
  act(() => root.render(<Probe {...initialProps} />));
  const render = (props) => act(async () => root.render(<Probe {...props} />));
  return { current, render };
}

const reply = (index, ids, hasMore = false) => act(async () => {
  requests[index].resolve({
    ok: true,
    status: 200,
    json: async () => ({ parts: ids.map((id) => ({ id })), pagination: { hasMore } }),
  });
});

const fail = (index) => act(async () => {
  requests[index].resolve({ ok: false, status: 500, json: async () => ({}) });
});

const loadMore = (feed) => act(async () => { feed.current.loadMore(); });
const ids = (feed) => feed.current.parts.map((part) => part.id);
const queries = () => requests.map((request) => request.query);

test('loads page one of 40 on mount with the search values', async () => {
  const feed = mountHook({ number: 'A1', description: 'bolt' });
  expect(queries()).toEqual(['?number=A1&description=bolt&limit=40']);
  expect(feed.current).toMatchObject({ parts: [], isLoading: true, error: null, isDone: false });
  await reply(0, [9, 8]);
  expect(ids(feed)).toEqual([9, 8]);
  expect(feed.current).toMatchObject({ isLoading: false, isListDone: true, isDone: true });
});

test('loadMore pages from the last id until there is no more', async () => {
  const feed = mountHook();
  await reply(0, [9, 8], true);
  await loadMore(feed);
  expect(queries()[1]).toBe('?limit=40&beforeId=8');
  await reply(1, [7]);
  await loadMore(feed);
  expect(ids(feed)).toEqual([9, 8, 7]);
  expect(requests).toHaveLength(2);
});

test('a second loadMore during a load sends no request', async () => {
  const feed = mountHook();
  await loadMore(feed);
  expect(requests).toHaveLength(1);
  await reply(0, [9], true);
  await loadMore(feed);
  await loadMore(feed);
  expect(requests).toHaveLength(2);
});

test('a repeated part shows once, newest first', async () => {
  const feed = mountHook();
  await reply(0, [9, 7], true);
  await loadMore(feed);
  await reply(1, [8, 7]);
  expect(ids(feed)).toEqual([9, 8, 7]);
});

test.each([
  ['search', { number: 'a' }, { number: 'ab' }, '?number=ab&limit=40'],
  ['description', {}, { description: 'nut' }, '?description=nut&limit=40'],
  ['list', { listId: 3 }, { listId: 4 }, '?limit=40&inList=4'],
])('after a %s change a slow older reply neither replaces nor adds', async (_name, before, after, query) => {
  const feed = mountHook(before);
  await feed.render(after);
  expect(queries()[1]).toBe(query);
  await reply(1, [5], true);
  await reply(0, [99]);
  expect(ids(feed)).toEqual([5]);
  expect(requests).toHaveLength(2);
  expect(feed.current).toMatchObject({ isListDone: !after.listId, isDone: false });
});

test('an older reply arriving first leaves the newer load running', async () => {
  const feed = mountHook();
  await feed.render({ number: 'a' });
  await reply(0, [99]);
  expect(feed.current).toMatchObject({ parts: [], isLoading: true });
  await loadMore(feed);
  expect(requests).toHaveLength(2);
});

test('a change clears the parts already loaded', async () => {
  const feed = mountHook();
  await reply(0, [9]);
  await feed.render({ number: 'a' });
  expect(feed.current).toMatchObject({ parts: [], isLoading: true, isDone: false });
});

test('a list loads to the end before the other parts start, each stage with its own cursor', async () => {
  const feed = mountHook({ listId: 3 });
  expect(queries()).toEqual(['?limit=40&inList=3']);
  await reply(0, [50, 2], true);
  expect(feed.current.isListDone).toBe(false);
  await loadMore(feed);
  expect(queries()[1]).toBe('?limit=40&beforeId=2&inList=3');
  await reply(1, [1]);
  expect(queries()[2]).toBe('?limit=40&notInList=3');
  expect(feed.current).toMatchObject({ isListDone: true, isDone: false, isLoading: true });
  await reply(2, [60, 40], true);
  await loadMore(feed);
  expect(queries()[3]).toBe('?limit=40&beforeId=40&notInList=3');
  await reply(3, [30]);
  expect(ids(feed)).toEqual([60, 50, 40, 30, 2, 1]);
  expect(feed.current).toMatchObject({ isDone: true, isLoading: false });
  expect(requests).toHaveLength(4);
});

test('an empty list moves straight on to the other parts', async () => {
  const feed = mountHook({ listId: 3 });
  await reply(0, []);
  expect(queries()[1]).toBe('?limit=40&notInList=3');
  await reply(1, [4]);
  expect(ids(feed)).toEqual([4]);
  expect(feed.current).toMatchObject({ isListDone: true, isDone: true });
});

test('a failed page keeps the parts and stops until retry asks for the same page', async () => {
  const feed = mountHook();
  await reply(0, [9], true);
  await loadMore(feed);
  await fail(1);
  expect(ids(feed)).toEqual([9]);
  expect(feed.current.isLoading).toBe(false);
  expect(feed.current.error.message).toBeTruthy();
  await loadMore(feed);
  expect(requests).toHaveLength(2);

  await act(async () => { feed.current.retry(); });
  expect(queries()[2]).toBe(queries()[1]);
  expect(feed.current).toMatchObject({ isLoading: true, error: null });
  await reply(2, [8]);
  expect(ids(feed)).toEqual([9, 8]);
  expect(feed.current).toMatchObject({ isLoading: false, isDone: true });
});

test('a failed first list page does not start the other parts, and retry repeats it', async () => {
  const feed = mountHook({ listId: 3 });
  await fail(0);
  expect(requests).toHaveLength(1);
  expect(feed.current).toMatchObject({ isListDone: false, isDone: false, isLoading: false });
  await act(async () => { feed.current.retry(); });
  expect(queries()[1]).toBe('?limit=40&inList=3');
});

test('retry without a failure sends no request', async () => {
  const feed = mountHook();
  await reply(0, [9], true);
  await act(async () => { feed.current.retry(); });
  expect(requests).toHaveLength(1);
});

test('a change after a failure clears the error and loads again', async () => {
  const feed = mountHook();
  await fail(0);
  await feed.render({ number: 'a' });
  expect(feed.current).toMatchObject({ error: null, isLoading: true });
  expect(queries()[1]).toBe('?number=a&limit=40');
});
