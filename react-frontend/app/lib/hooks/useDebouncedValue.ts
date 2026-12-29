"use client";

import { useEffect, useState } from "react";

/**
 * Returns a value that updates `delay` ms after the input stops changing.
 * Used to debounce live filter inputs (search box, etc.) so the React Query
 * key only changes after the user pauses typing.
 */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(handle);
  }, [value, delay]);

  return debounced;
}
