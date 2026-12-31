process.env.TZ = 'UTC';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { businessDay, businessStamp } = require('../../src/lib/businessDay');

beforeEach(() => { delete process.env.BUSINESS_TIME_ZONE; });

for (const [name, instant, day] of [
    ['late on 31 Dec Pacific stays in the old year', '2027-01-01T07:30:00Z', '2026-12-31'],
    ['Pacific midnight starts the new day', '2027-01-01T08:00:00Z', '2027-01-01'],
    ['the last second before summer midnight is the old day', '2026-07-02T06:59:59Z', '2026-07-01'],
    ['summer midnight is an hour earlier in UTC', '2026-07-02T07:00:00Z', '2026-07-02'],
]) {
    test(`businessDay: ${name}`, () => {
        assert.strictEqual(businessDay(new Date(instant)), day);
    });
}

test('businessDay defaults to the current instant', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T07:30:00Z') });
    assert.strictEqual(businessDay(), '2026-12-31');
});

test('BUSINESS_TIME_ZONE changes the zone at call time', () => {
    process.env.BUSINESS_TIME_ZONE = 'Asia/Tokyo';
    assert.strictEqual(businessDay(new Date('2026-12-31T15:00:00Z')), '2027-01-01');
});

test('a blank BUSINESS_TIME_ZONE uses Pacific', () => {
    process.env.BUSINESS_TIME_ZONE = '   ';
    assert.strictEqual(businessDay(new Date('2027-01-01T07:30:00Z')), '2026-12-31');
});

for (const [name, instant, stamp] of [
    ['shows Pacific midnight as 00', '2027-01-01T08:00:00Z', '2027-01-01 00:00'],
    ['uses a 24-hour clock', '2027-01-01T07:30:00Z', '2026-12-31 23:30'],
    ['follows summer time', '2026-07-01T20:05:00Z', '2026-07-01 13:05'],
]) {
    test(`businessStamp ${name}`, () => {
        assert.strictEqual(businessStamp(new Date(instant)), stamp);
    });
}

test('businessStamp defaults to now and follows BUSINESS_TIME_ZONE', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T15:45:00Z') });
    process.env.BUSINESS_TIME_ZONE = 'Asia/Tokyo';
    assert.strictEqual(businessStamp(), '2027-01-01 00:45');
});
