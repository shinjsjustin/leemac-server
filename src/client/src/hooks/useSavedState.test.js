import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useSavedState from './useSavedState';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const DEFAULTS = { name: 'none', page: 1 };

function mountHook(key) {
  const current = {};
  const Probe = () => {
    const [values, update] = useSavedState(key, DEFAULTS);
    Object.assign(current, { values, update });
    return null;
  };
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  return { current, unmount: () => act(() => root.unmount()) };
}

beforeEach(() => sessionStorage.clear());

test('update merges a partial and the result survives a remount', () => {
  const first = mountHook('k');
  act(() => first.current.update({ name: 'bolt' }));
  expect(first.current.values).toEqual({ name: 'bolt', page: 1 });
  first.unmount();

  const second = mountHook('k');
  expect(second.current.values).toEqual({ name: 'bolt', page: 1 });
  second.unmount();
});

test.each([
  ['bad JSON', '{nope', { name: 'none', page: 1 }],
  ['a saved null', 'null', { name: 'none', page: 1 }],
  ['wrongly typed values', '{"name":7,"page":"3"}', { name: 'none', page: 1 }],
  ['one wrongly typed value', '{"name":"nut","page":null}', { name: 'nut', page: 1 }],
  ['an unknown key', '{"page":4,"other":"x"}', { name: 'none', page: 4 }],
])('%s falls back to defaults', (_, saved, expected) => {
  sessionStorage.setItem('k', saved);
  const h = mountHook('k');
  expect(h.current.values).toEqual(expected);
  h.unmount();
});
