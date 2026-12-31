// What the admin chose for each line a 409 refused, keyed by line_id. Each entry keeps the number the
// server refused and the number typed at the time: they differ on an edited saved-list line.
export const JOIN = 'join';
export const NEW_NUMBER = 'new';

// part.number compares case-insensitively.
const normalize = (number) => String(number ?? '').trim().toLowerCase();
const isSame = (a, b) => normalize(a) === normalize(b);
const hasSeenNumber = (entry, line) =>
    isSame(line.part_number, entry.typed) || isSame(line.part_number, entry.refused);

const hasMovedOn = (entry, line) => {
    if (isSame(line.part_number, entry.refused)) return false;
    if (!isSame(line.part_number, entry.typed)) return true;
    return Boolean(line.source_part_id) && entry.choice === NEW_NUMBER;
};

// wasNew: a refused new number on a saved-list line must still replace the source part when joined.
export const isUsingNewNumber = (entry, line) => entry.wasNew || hasMovedOn(entry, line);

export const isAsking = (entry, line) => hasSeenNumber(entry, line);

export const recordRefusals = (state, refused, lines) => {
    const next = { ...state };
    refused.forEach(({ line_id, part_number, companies }) => {
        const line = lines.find((candidate) => candidate.id === line_id);
        const previous = state[line_id];
        next[line_id] = {
            companies,
            refused: part_number,
            typed: line.part_number,
            choice: null,
            wasNew: Boolean(previous) && isUsingNewNumber(previous, line),
        };
    });
    return next;
};

export const setChoice = (state, lineId, choice) => ({ ...state, [lineId]: { ...state[lineId], choice } });

// Joining was agreed for one number, so it does not carry to another. Returns state itself when nothing changes.
export const dropStaleChoices = (state, lines) =>
    lines.reduce((next, line) => {
        const entry = next[line.id];
        if (entry?.choice !== JOIN || hasSeenNumber(entry, line)) return next;
        return setChoice(next, line.id, null);
    }, state);

export const undecidedLineIds = (state, lines) =>
    lines
        .filter((line) => {
            const entry = state[line.id];
            return entry && entry.choice !== JOIN && !hasMovedOn(entry, line);
        })
        .map((line) => line.id);

export const choiceBody = (state, lines) =>
    lines.flatMap((line) => {
        const entry = state[line.id];
        if (!entry) return [];
        const flags = {
            ...(entry.choice === JOIN && { join_existing: true }),
            ...(isUsingNewNumber(entry, line) && { use_new_number: true }),
        };
        return Object.keys(flags).length ? [{ id: line.id, ...flags }] : [];
    });
