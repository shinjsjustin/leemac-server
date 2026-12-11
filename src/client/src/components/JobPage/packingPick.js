// A part ships unless include is explicitly false, so refilled and old forms start all ticked.
export const isPicked = (part) => part.include !== false;

export const setPicked = (parts, index, picked) =>
  parts.map((part, i) => (i === index ? { ...part, include: picked } : part));

export const hasPickedPart = (parts) => parts.some(isPicked);
