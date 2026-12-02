import * as React from "react";

/** `value`, but only after it has stopped changing for `ms`. A change restarts
 *  the wait, so a burst of keystrokes settles once, at the end. */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [settled, setSettled] = React.useState(value);
  React.useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}
