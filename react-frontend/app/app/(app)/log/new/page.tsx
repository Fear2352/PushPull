import NewLogClient from "./NewLogClient";

/**
 * /log/new — Server-component wrapper. The full flow lives in the client
 * child because IDB, mutations, and weight-unit conversion all need
 * browser APIs. The server component exists only to satisfy the Next.js
 * 16 App Router's server-first rendering model.
 */
export default function NewLogPage() {
  return <NewLogClient />;
}
