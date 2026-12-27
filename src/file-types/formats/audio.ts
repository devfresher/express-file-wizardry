import type { Detection } from '../types';
import { likely } from './helpers';

const MPEG_1 = 3;
const MPEG_2 = 2;
const RESERVED_VERSION = 1;
const BITRATES_MPEG_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_MPEG_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES = [44100, 48000, 32000];

const mp3FrameLength = (head: Buffer, at: number): number => {
  if (at + 4 > head.length || head[at] !== 0xff) return 0;
  const second = head[at + 1] as number;
  const third = head[at + 2] as number;
  const version = (second >> 3) & 3;
  const sampleRate = SAMPLE_RATES[(third >> 2) & 3];
  const bitrate = (version === MPEG_1 ? BITRATES_MPEG_1 : BITRATES_MPEG_2)[third >> 4];
  if ((second & 0xe6) !== 0xe2 || version === RESERVED_VERSION || !sampleRate || !bitrate) return 0;

  const divisor = version === MPEG_1 ? 1 : version === MPEG_2 ? 2 : 4;
  const samples = version === MPEG_1 ? 144 : 72;
  return Math.floor((samples * bitrate * 1000) / (sampleRate / divisor)) + ((third >> 1) & 1);
};

const isAdts = (head: Buffer, at: number): boolean => head[at] === 0xff && ((head[at + 1] as number) & 0xf6) === 0xf0;

const adtsFrameLength = (head: Buffer): number => {
  if (head.length < 7 || !isAdts(head, 0)) return 0;
  return (((head[3] as number) & 3) << 11) | ((head[4] as number) << 3) | ((head[5] as number) >> 5);
};

/** Raw MP3 and AAC have no signature, only repeating frames. */
export const detectAudioFrames = (head: Buffer): Detection | undefined => {
  const mp3 = mp3FrameLength(head, 0);
  if (mp3 > 0 && (mp3 + 4 > head.length || mp3FrameLength(head, mp3) > 0)) return likely('mp3');
  const aac = adtsFrameLength(head);
  if (aac >= 7 && (aac + 2 > head.length || isAdts(head, aac))) return likely('aac');
  return undefined;
};
