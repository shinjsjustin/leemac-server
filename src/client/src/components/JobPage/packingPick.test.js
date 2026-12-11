import { isPicked, setPicked, hasPickedPart } from './packingPick';

test.each([
  [{ number: 'A' }, true],
  [{ include: true }, true],
  [{ include: false }, false],
])('isPicked(%j) is %s', (part, expected) => {
  expect(isPicked(part)).toBe(expected);
});

test('setPicked sets include on one index and leaves the others and the input untouched', () => {
  const parts = [{ number: 'A' }, { number: 'B', include: true }, { number: 'C' }];
  const next = setPicked(parts, 1, false);
  expect(next).toEqual([{ number: 'A' }, { number: 'B', include: false }, { number: 'C' }]);
  expect(next[0]).toBe(parts[0]);
  expect(parts[1].include).toBe(true);
  expect(setPicked(parts, 0, true)[0]).toEqual({ number: 'A', include: true });
});

test.each([
  [[{ include: false }, { include: false }], false],
  [[{ include: false }, {}], true],
  [[{ include: true }], true],
])('hasPickedPart(%j) is %s', (parts, expected) => {
  expect(hasPickedPart(parts)).toBe(expected);
});
