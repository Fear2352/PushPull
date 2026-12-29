import "@testing-library/jest-dom/vitest";

// happy-dom does not implement IndexedDB. Polyfill it with fake-indexeddb so
// the IDB-using hooks (`useLocalDraft`) and modules (`lib/idb/*`) can be
// tested in the same test environment as everything else. The auto-import
// path patches the global `indexedDB` and related constructors.
import "fake-indexeddb/auto";
