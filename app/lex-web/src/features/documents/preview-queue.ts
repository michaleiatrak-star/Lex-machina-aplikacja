/**
 * Previews waiting for the user's confirmation, shown one at a time. A second preview used to replace
 * the first on screen: the first file then stayed "being processed" for good and no message could be
 * sent (user report 2026-12-29).
 */
export type QueuedPreview<Request extends { review: { documentId: string } }, Result> = {
  request: Request;
  resolve: (result: Result | null) => void;
};

/** Ends the preview of a document: every read waiting for it (the same file opened twice) gets the result. */
export function closePreview<Request extends { review: { documentId: string } }, Result>(
  queue: ReadonlyArray<QueuedPreview<Request, Result>>,
  documentId: string,
  result: Result | null
): Array<QueuedPreview<Request, Result>> {
  for (const entry of queue) if (entry.request.review.documentId === documentId) entry.resolve(result);
  return queue.filter((entry) => entry.request.review.documentId !== documentId);
}
