import { Transform, TransformCallback } from 'stream';
import { UploadError, UploadErrorDetails } from './errors';
import { HEAD_BYTES } from './types/detect';

/**
 * Holds back the start of a file until `check` has approved it, then lets the rest flow through while
 * counting it. Nothing comes out of a file that is rejected.
 */
export class Gate<T> extends Transform {
  /** Bytes so far. Not called `size` or `length`: the AWS SDK would take that for the final size. */
  received = 0;

  /** Resolves with the result of `check`, or rejects if the file fails before then. */
  readonly opened: Promise<T>;

  private held: Buffer[] | undefined = [];

  private open!: (result: T) => void;

  constructor(
    private readonly maxSize: number,
    private readonly about: UploadErrorDetails,
    private readonly check: (head: Buffer) => T,
  ) {
    super();
    this.opened = new Promise((resolve, reject) => {
      this.open = resolve;
      // Stays attached, so a late failure is never an uncaught 'error' event.
      this.on('error', reject);
      this.on('close', () => reject(new Error('The file stream was closed early')));
    });
    this.opened.catch(() => {});
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.received += chunk.length;
    if (this.received > this.maxSize) return done(new UploadError('FILE_TOO_LARGE', this.about));
    if (!this.held) return done(null, chunk);
    this.held.push(chunk);
    return this.received >= HEAD_BYTES ? this.release(done) : done();
  }

  override _flush(done: TransformCallback): void {
    if (this.held) this.release(done);
    else done();
  }

  private release(done: TransformCallback): void {
    const head = Buffer.concat(this.held as Buffer[]);
    this.held = undefined;
    try {
      this.open(this.check(head));
    } catch (error) {
      return done(error as Error);
    }
    return head.length > 0 ? done(null, head) : done();
  }
}
