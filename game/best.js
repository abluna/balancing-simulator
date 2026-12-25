// The best lap time, kept in storage when the browser allows it. Storage can be
// blocked or full, and the game must carry on either way.
export function createBest(getStorage, key) {
  let time = null;
  try {
    time = Number(getStorage().getItem(key)) || null;
  } catch {
    // No saved time to read.
  }
  return {
    get time() {
      return time;
    },
    /** Keep `lap` if it beats the best; true if it did. */
    offer(lap) {
      if (time !== null && lap >= time) return false;
      time = lap;
      try {
        getStorage().setItem(key, lap);
      } catch {
        // Kept for this visit only.
      }
      return true;
    },
  };
}
