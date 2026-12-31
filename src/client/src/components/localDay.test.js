import { localDay, localDateTime } from './localDay';

test('localDay gives the local calendar day, zero padded', () => {
  expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
});

test('localDay defaults to today', () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 23, 30));
  expect(localDay()).toBe('2026-12-31');
  jest.useRealTimers();
});

test('localDateTime gives the local day and minute of an ISO instant', () => {
  const iso = new Date(2026, 2, 4, 5, 6, 59).toISOString();
  expect(localDateTime(iso)).toBe('2026-03-04T05:06');
});

test.each([null, undefined, ''])('localDateTime gives an empty string for %p', (value) => {
  expect(localDateTime(value)).toBe('');
});
