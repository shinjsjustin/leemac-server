import {
  JOIN, NEW_NUMBER, recordRefusals, setChoice, dropStaleChoices, isAsking, isUsingNewNumber, undecidedLineIds, choiceBody,
} from './joinChoices';

const plain = (over = {}) => ({ id: 1, part_number: 'A-1', source_part_id: null, ...over });
const saved = (over = {}) => ({ id: 2, part_number: 'S-1', source_part_id: 9, ...over });
const refusal = (lineId, partNumber, companies = ['Acme']) => ({ line_id: lineId, part_number: partNumber, companies });
const refused = (lines, entries = lines.map((l) => refusal(l.id, l.part_number))) => recordRefusals({}, entries, lines);

test('records each refused line by line_id with no choice', () => {
  const state = refused([plain(), saved()], [refusal(2, 'S-1', ['Bolt'])]);
  expect(Object.keys(state)).toEqual(['2']);
  expect(state[2].companies).toEqual(['Bolt']);
  expect(state[2].choice).toBeNull();
});

test('a refused line with no choice is undecided and sends nothing', () => {
  const lines = [plain(), saved()];
  const state = refused(lines, [refusal(1, 'A-1')]);
  expect(undecidedLineIds(state, lines)).toEqual([1]);
  expect(choiceBody(state, lines)).toEqual([]);
});

test('join sends join_existing for that line only, without mutating the state', () => {
  const lines = [plain(), saved()];
  const before = refused(lines);
  const state = setChoice(before, 1, JOIN);
  expect(before[1].choice).toBeNull();
  expect(undecidedLineIds(state, lines)).toEqual([2]);
  expect(choiceBody(state, lines)).toEqual([{ id: 1, join_existing: true }]);
});

test('changing the number drops a join choice, even if it is typed back', () => {
  const state = setChoice(refused([plain()]), 1, JOIN);
  const changed = dropStaleChoices(state, [plain({ part_number: 'N-2' })]);
  expect(changed[1].choice).toBeNull();
  expect(undecidedLineIds(changed, [plain()])).toEqual([1]);
});

test('a case or space difference is not a new number', () => {
  const lines = [plain({ part_number: ' a-1 ' })];
  const state = dropStaleChoices(setChoice(refused([plain()]), 1, JOIN), lines);
  expect(state[1].choice).toBe(JOIN);
  expect(isUsingNewNumber(state[1], lines[0])).toBe(false);
});

test('a changed number counts as a new number and is no longer asked about', () => {
  const lines = [plain({ part_number: 'N-2' })];
  const state = refused([plain()]);
  expect(isAsking(state[1], lines[0])).toBe(false);
  expect(undecidedLineIds(state, lines)).toEqual([]);
  expect(choiceBody(state, lines)).toEqual([{ id: 1, use_new_number: true }]);
});

test('use a new number stays undecided while the refused number is on the line', () => {
  const lines = [plain(), saved()];
  const state = setChoice(setChoice(refused(lines), 1, NEW_NUMBER), 2, NEW_NUMBER);
  expect(undecidedLineIds(state, lines)).toEqual([1, 2]);
});

test('a saved-list line already edited before the refusal can use that number', () => {
  const lines = [saved({ part_number: 'E-5' })];
  const state = refused(lines, [refusal(2, 'S-1')]);
  expect(undecidedLineIds(state, lines)).toEqual([2]);
  const chosen = setChoice(state, 2, NEW_NUMBER);
  expect(isUsingNewNumber(chosen[2], lines[0])).toBe(true);
  expect(choiceBody(chosen, lines)).toEqual([{ id: 2, use_new_number: true }]);
});

test('an edited saved-list line changed back to the refused number is undecided and asked again', () => {
  const state = refused([saved({ part_number: 'E-5' })], [refusal(2, 'S-1')]);
  expect(undecidedLineIds(state, [saved()])).toEqual([2]);
  expect(isAsking(state[2], saved())).toBe(true);
});

test('an ordinary line whose join part is spelled differently still has the refused number', () => {
  const lines = [plain({ part_number: 'A1' })];
  const state = setChoice(refused(lines, [refusal(1, 'A-1')]), 1, NEW_NUMBER);
  expect(undecidedLineIds(state, lines)).toEqual([1]);
});

test('a second refusal keeps the other choices', () => {
  const lines = [plain(), saved()];
  const first = setChoice(refused(lines, [refusal(1, 'A-1')]), 1, JOIN);
  const second = recordRefusals(first, [refusal(2, 'S-1')], lines);
  expect(second[1].choice).toBe(JOIN);
  expect(undecidedLineIds(second, lines)).toEqual([2]);
});

test('a refused new number on a saved-list line is joined with both flags', () => {
  const first = refused([saved()]);
  const lines = [saved({ part_number: 'N-2' })];
  const second = recordRefusals(first, [refusal(2, 'N-2')], lines);
  expect(undecidedLineIds(second, lines)).toEqual([2]);
  expect(choiceBody(setChoice(second, 2, JOIN), lines)).toEqual([{ id: 2, join_existing: true, use_new_number: true }]);
});
