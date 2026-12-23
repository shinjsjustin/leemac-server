import React, { act } from 'react';
import { render } from '../../testUtils/render';
import JobList from './JobList';
import { apiFetch } from '../../api/apiFetch';

jest.mock('../AdminLayout/AdminLayout', () => ({ children }) => <>{children}</>);
jest.mock('../FinancesPage/ReportDownload', () => () => null);
jest.mock('../../api/apiFetch', () => ({ apiFetch: jest.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const reply = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const jobsReply = (...numbers) => reply({
  jobs: numbers.map((n, i) => ({ id: i + 1, job_number: n, created_at: '2026-01-02T03:04:00Z' })),
  pagination: { hasMore: true },
});
const otherReply = async (url) =>
  url === '/internal/finances/overview'
    ? reply({ periods: [{ id: 7, lable: 'Q4' }] })
    : reply([]);

let jobRequests;
let scrollToEnd;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  jobRequests = [];
  apiFetch.mockReset();
  apiFetch.mockImplementation((url) => {
    if (!url.startsWith('/internal/job/getjobs')) return otherReply(url);
    return new Promise((resolve, reject) => jobRequests.push({ url, resolve, reject }));
  });
  window.IntersectionObserver = class {
    constructor(callback) { scrollToEnd = () => callback([{ isIntersecting: true }]); }
    observe() {}
    disconnect() {}
  };
});

const mount = async () => {
  let view;
  await act(async () => { view = render(<JobList />); });
  return view;
};
const answer = (index, response) => act(async () => { jobRequests[index].resolve(response); });
const find = (view, selector) => view.container.querySelector(selector);
const button = (view, text) =>
  [...view.container.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const header = (view, text) =>
  [...view.container.querySelectorAll('th')].find((th) => th.textContent.startsWith(text));
const type = (element, value) => act(async () => {
  const proto = Object.getPrototypeOf(element);
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const click = (element) => act(async () => { element.click(); });
const searchAttention = async (view, value) => {
  await type(find(view, 'input[placeholder="Search attention..."]'), value);
  await click(button(view, 'Search'));
};
const shownJobs = (view) =>
  [...view.container.querySelectorAll('tbody tr')].map((row) => row.cells[0].textContent);

test('remount restores search, filters and sort and fetches with them first', async () => {
  const first = await mount();
  await searchAttention(first, 'Kim & co');
  await type(find(first, 'select[aria-label="Period"]'), '7');
  await type(find(first, 'input[aria-label="From"]'), '2026-01-01');
  await type(find(first, 'input[aria-label="To"]'), '2026-02-01');
  await click(header(first, 'PO Date'));
  first.unmount();

  jobRequests = [];
  const second = await mount();
  expect(jobRequests.map((r) => r.url)).toEqual([
    '/internal/job/getjobs?sortBy=po_date&order=asc&limit=35&offset=0&attention=Kim%20%26%20co&periodId=7',
  ]);
  expect(find(second, 'input[placeholder="Search attention..."]').value).toBe('Kim & co');
  expect(find(second, 'select[aria-label="Period"]').value).toBe('7');
  expect(find(second, 'input[aria-label="From"]').value).toBe('2026-01-01');
  expect(find(second, 'input[aria-label="To"]').value).toBe('2026-02-01');
  second.unmount();
});

test('Clear empties the attention search and keeps period, dates and sort', async () => {
  sessionStorage.setItem('adminJobListSearch', JSON.stringify({
    attentionSearch: 'Kim', periodId: '7', from: '2026-01-01', to: '2026-02-01',
    sortBy: 'po_date', order: 'asc',
  }));
  const view = await mount();
  await click(button(view, 'Clear'));

  expect(find(view, 'input[placeholder="Search attention..."]').value).toBe('');
  expect(jobRequests[jobRequests.length - 1].url).toBe(
    '/internal/job/getjobs?sortBy=po_date&order=asc&limit=35&offset=0&attention=&periodId=7'
  );
  expect(JSON.parse(sessionStorage.getItem('adminJobListSearch'))).toEqual({
    attentionSearch: '', periodId: '7', from: '2026-01-01', to: '2026-02-01',
    sortBy: 'po_date', order: 'asc',
  });
  view.unmount();
});

test('a change made while a page loads fetches and the older reply never shows', async () => {
  const view = await mount();
  await searchAttention(view, 'Lee');
  expect(jobRequests).toHaveLength(2);
  expect(jobRequests[1].url).toContain('&attention=Lee');

  await answer(0, jobsReply('OLD'));
  expect(shownJobs(view)).toEqual([]);
  expect(view.container.textContent).toContain('Loading more jobs...');

  await answer(1, jobsReply('NEW'));
  expect(shownJobs(view)).toEqual(['NEW']);
  expect(view.container.textContent).not.toContain('Loading more jobs...');
  view.unmount();
});

test('a sort change during a scroll load drops that page when it arrives late', async () => {
  const view = await mount();
  await answer(0, jobsReply('A'));
  await act(async () => { scrollToEnd(); });
  expect(jobRequests[1].url).toContain('offset=35');

  await click(header(view, 'Job #'));
  await answer(2, jobsReply('SORTED'));
  await answer(1, jobsReply('STALE'));
  expect(shownJobs(view)).toEqual(['SORTED']);

  await act(async () => { scrollToEnd(); });
  expect(jobRequests[3].url).toContain('offset=35');
  view.unmount();
});

test('an older failure is ignored while the latest request is still loading', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const view = await mount();
  await searchAttention(view, 'Lee');
  await act(async () => { jobRequests[0].reject(new Error('offline')); });

  expect(error).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain('Loading more jobs...');
  error.mockRestore();
  view.unmount();
});

test('scrolling while a page loads does not request another', async () => {
  const view = await mount();
  await answer(0, jobsReply('A'));
  await act(async () => { scrollToEnd(); });
  await act(async () => { scrollToEnd(); });
  expect(jobRequests).toHaveLength(2);
  view.unmount();
});
