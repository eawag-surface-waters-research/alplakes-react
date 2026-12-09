// Shared time-to-frame rules for animated layers. Frames are evenly spaced and
// inclusive of both ends: frame 0 is at `start`, frame length-1 at `end`.
// Times may be Dates or millisecond numbers.

export const frameTimestep = (start, end, length) =>
  length > 1 ? (end - start) / (length - 1) : 1;

// Index of the frame closest to `datetime`, clamped to the data.
export const nearestFrame = (datetime, start, end, length) => {
  if (length <= 1) return 0;
  const timestep = frameTimestep(start, end, length);
  return Math.max(
    0,
    Math.min(Math.round((datetime - start) / timestep), length - 1),
  );
};

export const isOutOfRange = (datetime, start, end) =>
  datetime < start || datetime > end;
