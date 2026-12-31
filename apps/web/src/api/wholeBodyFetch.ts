/**
 * `fetch`, with a streamed request body read into memory first. Chrome streams an upload only over
 * HTTP/2, so on plain HTTP, as with the dev server, it would fail; and every upload here is one
 * image already in memory.
 */
export const wholeBodyFetch: typeof globalThis.fetch = async (input, init) => {
  const body = init?.body
  return globalThis.fetch(
    input,
    body instanceof ReadableStream ? { ...init, body: await new Response(body).arrayBuffer() } : init
  )
}
