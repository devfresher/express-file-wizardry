import type { IncomingMessage, ServerResponse } from 'http';
import { MB } from '../constants';

/** Always read at least this much more, so a client only slightly over a limit still gets a normal response. */
const MIN_ALLOWANCE = MB;
/** How long a client that is cut off has to read the response. */
const LINGER_MS = 2000;

/**
 * Deals with the rest of a rejected upload. The response can be sent at once, while up to `allowance`
 * more bytes are read and thrown away. A client still sending after that is disconnected.
 *
 * Closing straight away would be simpler, but resets the connection, and many clients then report a
 * network error instead of showing the response.
 */
export const discardBody = (req: IncomingMessage, res: ServerResponse, allowance: number): void => {
  if (req.readableEnded || req.destroyed) return;
  let left = Math.max(allowance, MIN_ALLOWANCE);

  const hangUp = (): void => {
    // HTTP/2 streams stop by themselves when nobody reads them, and share one connection.
    if (req.httpVersionMajor > 1) return;
    const { socket } = req;
    socket.end();
    const timer = setTimeout(() => socket.destroy(), LINGER_MS);
    socket.once('close', () => clearTimeout(timer));
  };

  const discard = (chunk: Buffer): void => {
    left -= chunk.length;
    if (left >= 0) return;
    req.off('data', discard);
    req.pause();
    if (res.writableFinished) hangUp();
    else res.once('finish', hangUp);
  };

  req.on('data', discard);
  req.resume();
};
