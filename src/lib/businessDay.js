const DEFAULT_TIME_ZONE = 'America/Los_Angeles';

// Production runs in UTC, so calendar days must be read in the shop's zone.
function zonedParts(instant) {
    const format = new Intl.DateTimeFormat('en-US', {
        timeZone: process.env.BUSINESS_TIME_ZONE?.trim() || DEFAULT_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    });
    return Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, value]));
}

function businessDay(instant = new Date()) {
    const { year, month, day } = zonedParts(instant);
    return `${year}-${month}-${day}`;
}

function businessStamp(instant = new Date()) {
    const { hour, minute } = zonedParts(instant);
    return `${businessDay(instant)} ${hour}:${minute}`;
}

module.exports = { businessDay, businessStamp };
