/**
 * The served answer, rebuilt from the bytes the host bounded (src/mcp.ts). Free of Worker APIs so
 * it is unit-tested directly.
 */

/** Statuses whose answer has no body (Fetch: a "null body status"); 101 never reaches a handler. */
const NULL_BODY = new Set([204, 205, 304]);

/**
 * An answer without content (the 202 a notification gets, or a null body status) is sent without
 * a body: the Fetch standard refuses a body for 204, 205 and 304, which would otherwise become the
 * host's 500.
 */
export function answerFrom(bytes: ArrayBuffer, response: Response): Response {
  const body = bytes.byteLength === 0 || NULL_BODY.has(response.status) ? null : bytes;
  return new Response(body, { status: response.status, headers: response.headers });
}
