// Answers can come back in another order than they were asked for. For each name: an answer older than the one on the
// screen is dropped, and a newer request that failed does not throw away an older answer that still arrives. Pure.
export function answerOrder() {
  const asked = {}, shown = {};
  return {
    ask: name => (asked[name] = (asked[name] || 0) + 1),            // -> the turn of this request
    take(name, turn) {                                              // -> whether this answer is to be shown
      if (turn <= (shown[name] || 0)) return false;
      shown[name] = turn;
      return true;
    },
    latest: (name, turn) => turn === asked[name],                   // only the last request's failure is told
  };
}
