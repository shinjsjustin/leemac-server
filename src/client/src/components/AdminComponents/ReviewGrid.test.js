import React, { act } from 'react';
import { Simulate } from 'react-dom/test-utils';
import { render } from '../../testUtils/render';
import ReviewGrid from './ReviewGrid';

jest.mock('../PdfImage', () => ({
  PdfThumbnail: ({ previewUrl, onClick }) => (
    <div className="thumb" data-url={previewUrl} onClick={onClick} />
  ),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const LINE = {
  id: 7,
  part_number: 'A1',
  description: 'bracket',
  rev: 'B',
  material: 'AL',
  finish: 'anodize',
  quantity: 5,
  price: 12.5,
  bourne_suggestion: {},
  files: [],
};

const mount = (props) => {
  let view;
  act(() => {
    view = render(<ReviewGrid lines={[LINE]} onChange={() => {}} {...props} />);
  });
  return view;
};

const byLabel = (container, text) =>
  [...container.querySelectorAll('label')].find((l) => l.textContent === text);

test('labels inputs for all seven fields with number types for quantity and price', () => {
  const { container } = mount();
  const expected = {
    'Part number': 'A1', Description: 'bracket', Rev: 'B', Material: 'AL',
    Finish: 'anodize', Quantity: '5', Price: '12.5',
  };
  Object.entries(expected).forEach(([label, value]) => {
    const input = container.querySelector(`#${byLabel(container, label).htmlFor}`);
    expect(input.value).toBe(value);
  });
  const price = container.querySelector(`#${byLabel(container, 'Price').htmlFor}`);
  expect(price.type).toBe('number');
  expect(price.step).toBe('0.01');
  expect(container.querySelector(`#${byLabel(container, 'Quantity').htmlFor}`).type).toBe('number');
});

test('editing a field calls onChange with the updated lines', () => {
  const onChange = jest.fn();
  const { container } = mount({ onChange });
  const input = container.querySelector(`#${byLabel(container, 'Material').htmlFor}`);
  act(() => Simulate.change(input, { target: { value: 'SS' } }));
  expect(onChange).toHaveBeenCalledWith([{ ...LINE, material: 'SS' }]);
});

test('shows a hint for differing suggestions only and applies it on Use click', () => {
  const onChange = jest.fn();
  const line = {
    ...LINE,
    bourne_suggestion: { rev: 'C', material: 'AL', finish: 'black', price: 99 },
  };
  const { container } = mount({ lines: [line], onChange });
  const text = container.textContent;
  expect(text).toContain('Bourne: C');
  expect(text).toContain('Bourne: black');
  expect(text).not.toContain('Bourne: AL');
  expect(text).not.toContain('99');
  expect(onChange).not.toHaveBeenCalled();
  const uses = [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Use');
  expect(uses).toHaveLength(2);
  act(() => Simulate.click(uses[0]));
  expect(onChange).toHaveBeenCalledWith([{ ...line, rev: 'C' }]);
});

test('lists matches with labels, part links, description and history rows, or New part when empty', () => {
  const matches = {
    7: [
      {
        id: 3, number: 'A1', description: 'bracket', match: 'join',
        history: [{ job_number: 'J100', price: 12.5, quantity: 5, rev: 'B' }, { job_number: 'J200', price: 11, quantity: 10, rev: 'A' }],
      },
      { id: 4, number: 'A1-2', description: 'bracket long', match: 'similar', history: [] },
    ],
  };
  const view = mount({ matches });
  const items = [...view.container.querySelectorAll('.review-match')];
  expect(items).toHaveLength(2);
  expect(items[0].textContent).toContain('Will join');
  expect(items[0].textContent).not.toContain('Similar');
  expect(items[1].textContent).toContain('Similar');
  expect(items[1].textContent).not.toContain('Will join');
  const link = items[0].querySelector('a');
  expect(link.getAttribute('href')).toBe('/part/3');
  expect(link.textContent).toBe('open');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(items[0].textContent).toContain('bracket');
  const rows = [...items[0].querySelectorAll('.review-match-job')].map((r) => r.textContent);
  expect(rows).toHaveLength(2);
  ['J100', '12.5', '5', 'B'].forEach((t) => expect(rows[0]).toContain(t));
  ['J200', '11', '10', 'A'].forEach((t) => expect(rows[1]).toContain(t));
  expect(items[1].querySelector('a').getAttribute('href')).toBe('/part/4');
  expect(view.container.textContent).not.toContain('New part');
  view.unmount();

  const empty = mount({ matches: { 7: [] } });
  expect(empty.container.textContent).toContain('New part');
  expect(empty.container.querySelector('a')).toBeNull();
  empty.unmount();

  const unchecked = mount();
  expect(unchecked.container.textContent).not.toContain('New part');
  unchecked.unmount();
});

test('line files open via onOpenFile and errors show on their line', () => {
  const file = { id: 4, filename: 'dwg.pdf' };
  const onOpenFile = jest.fn();
  const { container } = mount({
    lines: [{ ...LINE, files: [file] }],
    onOpenFile,
    errors: { 7: 'Price is required' },
  });
  const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'dwg.pdf');
  act(() => Simulate.click(button));
  expect(onOpenFile).toHaveBeenCalledWith(file);
  expect(container.textContent).toContain('Price is required');
});

test('readOnly renders text without inputs or Use buttons', () => {
  const line = { ...LINE, bourne_suggestion: { rev: 'C' } };
  const { container } = mount({ lines: [line], readOnly: true });
  expect(container.querySelector('input')).toBeNull();
  expect(container.textContent).toContain('bracket');
  expect(container.textContent).toContain('12.5');
  expect(container.textContent).not.toContain('Use');
});

const DRAWING = { id: 9, filename: 'part.pdf' };

test('part drawings open via onOpenPartFile under a Part drawings label', () => {
  const onOpenPartFile = jest.fn();
  const { container } = mount({ lines: [{ ...LINE, part_files: [DRAWING] }], onOpenPartFile });
  expect(container.textContent).toContain('Part drawings');
  const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'part.pdf');
  act(() => Simulate.click(button));
  expect(onOpenPartFile).toHaveBeenCalledWith(DRAWING);
});

test('no Part drawings label when the line has no part files', () => {
  const { container } = mount({ lines: [{ ...LINE, part_files: [] }] });
  expect(container.textContent).not.toContain('Part drawings');
});

test.each([
  ['differs', { source_part_id: 3, source_part_number: 'P-1', part_number: 'P-2' }, true],
  ['is cleared', { source_part_id: 3, source_part_number: 'P-1', part_number: null }, true],
  ['matches', { source_part_id: 3, source_part_number: 'P-1', part_number: 'P-1' }, false],
  ['has no source part', { source_part_id: null, source_part_number: null, part_number: 'P-2' }, false],
])('edit warning when part number %s: %s', (_name, over, isShown) => {
  const { container } = mount({ lines: [{ ...LINE, ...over }] });
  const warning = container.querySelector('.review-warning');
  if (!isShown) return expect(warning).toBeNull();
  expect(warning.textContent).toBe(
    'Edited from P-1. The job will use the original part P-1; remove this line to drop it.'
  );
});

test('Remove line calls onRemoveLine with the line id, and is absent when readOnly', () => {
  const onRemoveLine = jest.fn();
  const editable = mount({ onRemoveLine });
  const button = [...editable.container.querySelectorAll('button')].find((b) => b.textContent === 'Remove line');
  act(() => Simulate.click(button));
  expect(onRemoveLine).toHaveBeenCalledWith(7);
  editable.unmount();

  const readOnly = mount({ onRemoveLine, readOnly: true });
  expect([...readOnly.container.querySelectorAll('button')].some((b) => b.textContent === 'Remove line')).toBe(false);
  readOnly.unmount();
});

describe('fill from matches', () => {
  const job = { job_number: 'J100', price: 12.5, quantity: 5, rev: 'C', material: 'SS', finish: 'paint' };
  const matches = {
    7: [{ id: 3, number: 'A1-X', description: 'long bracket', match: 'join', history: [job] }],
  };

  test('clicking a part entry calls onFillLine with the part-filled line', () => {
    const onFillLine = jest.fn();
    const view = mount({ matches, onFillLine });
    act(() => Simulate.click(view.container.querySelector('.review-match button')));
    expect(onFillLine).toHaveBeenCalledTimes(1);
    expect(onFillLine).toHaveBeenCalledWith({ ...LINE, part_number: 'A1-X', description: 'long bracket' });
    view.unmount();
  });

  test('clicking a history row calls onFillLine with the job-filled line', () => {
    const onFillLine = jest.fn();
    const view = mount({ matches, onFillLine });
    act(() => Simulate.click(view.container.querySelector('.review-match-job')));
    expect(onFillLine).toHaveBeenCalledWith({
      ...LINE, part_number: 'A1-X', description: 'long bracket', rev: 'C', material: 'SS', finish: 'paint', price: 12.5,
    });
    view.unmount();
  });

  test('history rows with the same job number are all rendered', () => {
    const dup = { 7: [{ ...matches[7][0], history: [job, { ...job, price: 9 }] }] };
    const view = mount({ matches: dup, onFillLine: () => {} });
    expect(view.container.querySelectorAll('.review-match-job')).toHaveLength(2);
    view.unmount();
  });

  test('read-only reviews show entries as plain text with no fill buttons', () => {
    const view = mount({ matches, onFillLine: () => {}, readOnly: true });
    expect(view.container.querySelector('.review-match').textContent).toContain('A1-X');
    expect(view.container.querySelector('.review-match').textContent).toContain('J100');
    expect(view.container.querySelectorAll('.review-match button')).toHaveLength(0);
    view.unmount();
  });
});

describe('lazy PDF previews', () => {
  const PDF = { id: 4, filename: 'dwg.pdf', mimetype: 'application/pdf' };
  const PART_PDF = { id: 9, filename: 'part.pdf', mimetype: 'application/pdf' };
  const STEP = { id: 5, filename: 'model.step', mimetype: 'application/step' };
  let observers;
  let originalObserver;

  beforeEach(() => {
    observers = [];
    originalObserver = window.IntersectionObserver;
    window.IntersectionObserver = jest.fn(function Observer(callback) {
      this.observe = jest.fn();
      this.disconnect = jest.fn();
      this.callback = callback;
      observers.push(this);
    });
  });
  afterEach(() => { window.IntersectionObserver = originalObserver; });

  const intersect = (observer) =>
    act(() => observer.callback([{ isIntersecting: true }]));

  test('requests a line PDF only after its box intersects, then disconnects', () => {
    const onNeedPreview = jest.fn();
    const { container } = mount({ lines: [{ ...LINE, files: [PDF] }], onNeedPreview });
    expect(container.querySelector('.review-preview').textContent).toContain('dwg.pdf');
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'dwg.pdf')).toBe(false);
    expect(onNeedPreview).not.toHaveBeenCalled();
    act(() => observers[0].callback([{ isIntersecting: false }]));
    expect(onNeedPreview).not.toHaveBeenCalled();
    intersect(observers[0]);
    expect(onNeedPreview).toHaveBeenCalledWith('line', PDF);
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  test('requests a part drawing PDF with kind part', () => {
    const onNeedPreview = jest.fn();
    mount({ lines: [{ ...LINE, part_files: [PART_PDF] }], onNeedPreview });
    intersect(observers[0]);
    expect(onNeedPreview).toHaveBeenCalledWith('part', PART_PDF);
  });

  test('requests on mount when IntersectionObserver is missing', () => {
    delete window.IntersectionObserver;
    const onNeedPreview = jest.fn();
    mount({ lines: [{ ...LINE, files: [PDF] }], onNeedPreview });
    expect(onNeedPreview).toHaveBeenCalledWith('line', PDF);
  });

  test('shows the thumbnail with its url and opens it on click', () => {
    const onOpenPreview = jest.fn();
    const { container } = mount({
      lines: [{ ...LINE, files: [PDF], part_files: [PART_PDF] }],
      previews: { 'line:4': 'blob:l', 'part:9': 'blob:p' },
      onOpenPreview,
    });
    const thumbs = container.querySelectorAll('.thumb');
    expect([...thumbs].map((t) => t.dataset.url)).toEqual(['blob:l', 'blob:p']);
    act(() => Simulate.click(thumbs[1]));
    expect(onOpenPreview).toHaveBeenCalledWith('blob:p');
  });

  test('non-PDF files and failed PDFs render filename buttons without observing', () => {
    const onOpenFile = jest.fn();
    const { container } = mount({
      lines: [{ ...LINE, files: [STEP, PDF] }],
      previews: { 'line:4': null },
      onOpenFile,
    });
    const buttons = [...container.querySelectorAll('button')].filter((b) => b.textContent.endsWith('.step') || b.textContent === 'dwg.pdf');
    expect(buttons.map((b) => b.textContent)).toEqual(['model.step', 'dwg.pdf']);
    act(() => Simulate.click(buttons[1]));
    expect(onOpenFile).toHaveBeenCalledWith(PDF);
    expect(observers).toHaveLength(0);
  });
});

describe('refused part numbers', () => {
  const entry = { companies: ['Acme', 'Bolt Co'], refused: 'A1', typed: 'A1', choice: null, wasNew: false };
  const named = (container, text) => [...container.querySelectorAll('button')].find((b) => b.textContent === text);

  test('warns on the refused line only, naming every company', () => {
    const view = mount({ lines: [LINE, { ...LINE, id: 8 }], refusals: { 7: entry } });
    const text = view.container.textContent;
    const sentence = 'This part number belongs to Acme and Bolt Co. If you join it, both clients can see its drawings.';
    expect(text.split(sentence)).toHaveLength(2);
    view.unmount();
  });

  test('Join anyway and Use a new number report the choice, and the latter focuses the number field', () => {
    const onJoinChoice = jest.fn();
    const view = mount({ refusals: { 7: entry }, onJoinChoice });
    document.body.appendChild(view.container);
    act(() => Simulate.click(named(view.container, 'Join anyway')));
    expect(onJoinChoice).toHaveBeenLastCalledWith(7, 'join');
    act(() => Simulate.click(named(view.container, 'Use a new number')));
    expect(onJoinChoice).toHaveBeenLastCalledWith(7, 'new');
    expect(document.activeElement.id).toBe('review-7-part_number');
    view.unmount();
    view.container.remove();
  });

  test('hides the Edited from warning on a saved-list line using a new number', () => {
    const line = { ...LINE, source_part_id: 3, source_part_number: 'P-1', part_number: 'E-5' };
    const refused = { ...entry, refused: 'P-1', typed: 'E-5' };
    const asked = mount({ lines: [line], refusals: { 7: refused } });
    expect(asked.container.textContent).toContain('Edited from P-1');
    asked.unmount();
    const chosen = mount({ lines: [line], refusals: { 7: { ...refused, choice: 'new' } } });
    expect(chosen.container.textContent).not.toContain('Edited from');
    chosen.unmount();
  });
});
