import React, { act, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { render } from '../../testUtils/render';
import PartCards from './PartCards';
import { fetchAdminDrawingUrl } from '../../api/adminDrawing';
import { renderPdfPagesToImages } from '../PdfImage';
import * as api from '../../api/adminPartListsApi';

jest.mock('../../api/adminDrawing', () => ({ fetchAdminDrawingUrl: jest.fn() }));
jest.mock('../PdfImage', () => ({ renderPdfPagesToImages: jest.fn() }));
jest.mock('../../api/adminPartListsApi');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const DRAWING = { id: 70, filename: 'a.pdf' };
const PARTS = [
  { id: 7, number: 'A1', description: 'Long bracket', latest_drawing: DRAWING },
  { id: 8, number: 'B2', description: null, latest_drawing: null },
];
const LISTS = [{ id: 1, name: 'Brackets', part_ids: [7] }];

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const click = (el) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });

let view;
let visited;
let props;

function Visits() {
  const location = useLocation();
  useEffect(() => { visited.push(location.pathname); }, [location]);
  return null;
}

const mount = async (over = {}) => {
  props = { parts: PARTS, lists: LISTS, onListChanged: jest.fn(), ...over };
  view = render(<><PartCards {...props} /><Visits /></>);
  await flush();
  return view.container;
};
const link = (c, number) => [...c.querySelectorAll('a')].find((a) => a.textContent === number);
const listsButton = (c) => [...c.querySelectorAll('button')].find((b) => b.textContent === 'Lists');

beforeEach(() => {
  jest.resetAllMocks();
  visited = [];
  URL.revokeObjectURL = jest.fn();
  fetchAdminDrawingUrl.mockResolvedValue({ ok: true, url: 'blob:a' });
  renderPdfPagesToImages.mockResolvedValue(['data:img']);
});
afterEach(() => { view && view.unmount(); view = null; });

describe('PartCards', () => {
  it('opens /part/:id once when a card link is activated', async () => {
    const c = await mount();
    expect(link(c, 'A1').getAttribute('href')).toBe('/part/7');
    click(link(c, 'A1'));
    expect(visited).toEqual(['/', '/part/7']);
  });

  it('titles each link with the full number and description', async () => {
    const c = await mount();
    expect(link(c, 'A1').title).toBe('A1 Long bracket');
    expect(link(c, 'B2').title).toBe('B2');
  });

  it('loads drawings through a queue that fetches with the admin route', async () => {
    // The page-wide queue caches by drawing id, so use one no other test has rendered.
    const drawing = { id: 99, filename: 'b.pdf' };
    const c = await mount({ parts: [{ ...PARTS[0], latest_drawing: drawing }, PARTS[1]] });
    expect(fetchAdminDrawingUrl).toHaveBeenCalledWith(drawing);
    expect(c.querySelector('img').getAttribute('src')).toBe('data:img');
    expect(c.textContent).toContain('No drawing');
  });

  it('has no tick box unless onToggleTick is given', async () => {
    const c = await mount();
    expect(c.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('ticks a part by its number without opening it', async () => {
    const onToggleTick = jest.fn();
    const c = await mount({ onToggleTick, tickedIds: new Set([8]) });
    const first = c.querySelector('input[aria-label="Add A1"]');
    expect(first.checked).toBe(false);
    expect(c.querySelector('input[aria-label="Add B2"]').checked).toBe(true);
    click(first);
    expect(onToggleTick).toHaveBeenCalledWith(7);
    expect(visited).toEqual(['/']);
  });

  it('opens the Lists menu and saves from it without opening the part', async () => {
    const updated = { id: 1, name: 'Brackets', part_ids: [] };
    api.removePartsFromList.mockResolvedValue({ ok: true, data: updated });
    const c = await mount();
    click(listsButton(c));
    const box = c.querySelector('input[type="checkbox"]');
    expect(box.checked).toBe(true);
    click(box);
    await flush();
    expect(api.removePartsFromList).toHaveBeenCalledWith(1, [7]);
    expect(props.onListChanged).toHaveBeenCalledWith(updated);
    expect(visited).toEqual(['/']);
  });

  it('names who a part is hidden from only when hiddenNames is given', async () => {
    const c = await mount({ hiddenNames: (part) => (part.id === 7 ? ['Acme', 'Bolt Co'] : []) });
    expect(c.textContent).toContain('Hidden from Acme, Bolt Co');
    expect(c.textContent.match(/Hidden from/g)).toHaveLength(1);
    view.unmount();
    expect((await mount()).textContent).not.toContain('Hidden from');
  });

  it('adds skeletonCount placeholder cards after the parts', async () => {
    const c = await mount({ skeletonCount: 3 });
    expect(c.querySelectorAll('[aria-hidden="true"]')).toHaveLength(3);
    expect(c.querySelectorAll('a')).toHaveLength(2);
  });
});
