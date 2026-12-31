const pad = (n) => String(n).padStart(2, '0');

export const localDay = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const localDateTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return `${localDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
