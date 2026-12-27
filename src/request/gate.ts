import { Transform, TransformCallback } from 'stream';
import { HEAD_BYTES } from '../constants';
import { UploadError, UploadErrorDetails } from '../errors';
import type { ResolvedType } from '../file-types/types';

/**
 * Holds back the start of a file until `check` has approved it, then lets the rest flow through while
 * counting it. Nothing comes out of a file that is rejected.
 */
export class Gate extends Transform {
  /** Bytes so far. Not called `size` or `length`: the AWS SDK would take that for the final size. */
  received = 0;
  readonly opened: Promise<ResolvedType>;
  private held: Buffer[] | undefined = [];
  private open!: (type: ResolvedType) => void;

  constructor(
    private readonly maxSize: number,
    private readonly details: UploadErrorDetails,
    private readonly check: (head: Buffer) => ResolvedType,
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
    if (this.received > this.maxSize) return done(new UploadError('FILE_TOO_LARGE', this.details));
    if (!this.held) return done(null, chunk);
    this.held.push(chunk);
    return this.received >= HEAD_BYTES ? this.release(this.held, done) : done();
  }

  override _flush(done: TransformCallback): void {
    if (this.held) this.release(this.held, done);
    else done();
  }

  private release(held: Buffer[], done: TransformCallback): void {
    const head = Buffer.concat(held);
    this.held = undefined;
    try {
      this.open(this.check(head));
    } catch (error) {
      return done(error as Error);
    }
    return head.length > 0 ? done(null, head) : done();
  }
}
