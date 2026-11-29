// Names and small lookups the workspace files share. Moved here from App.jsx
// unchanged when its render tree was split up.

import { Film, Music } from 'lucide-react';
import { refAudioCapacity, refVideoCapacity } from '../catalog.js';

// What each kind of queued job is called in the Batch Manager. Local ffmpeg work
// sits in the same queue as the remote generations — it is the slowest thing
// here, and a compile you cannot see running is a compile you start twice.
export const JOB_TYPE_LABELS = {
  image: 'Image Prompt',
  video: 'Video Prompt',
  lipsync: 'Lip Sync',
  compile: 'FFmpeg Compile',
  watermark: 'FFmpeg Watermark',
  render: 'FFmpeg Render'
};

/**
 * The two kinds of positional media reference a shot can carry beside its
 * images: what each is called, where it lives on the shot, and how a video
 * model's capacity for it is read. Audio and video are the same mechanism —
 * slots the prompt names by position — so they share one row component and
 * one set of handlers, parameterised by this table.
 */
export const MEDIA_REF_KINDS = {
  audio: {
    field: 'audioRefs', token: 'audio', noun: 'Audio', accept: 'audio/*', Icon: Music,
    capacity: (modelId) => refAudioCapacity('video', modelId),
    placeholder: 'https://…/vocal.mp3 or asset://…',
    urlHint: 'A public mp3 or wav URL the model can fetch, or an asset:// id from the Atlas Asset Library. 15 seconds across all clips.',
    fileHint: 'Upload a clip from disk. Works on the Fal models, which host it for you; the Atlas ones need a URL or an asset:// id.',
    example: 'she sings @audio1',
    use: 'sing, speak or cut to them'
  },
  video: {
    field: 'videoRefs', token: 'video', noun: 'Video', accept: 'video/*', Icon: Film,
    capacity: (modelId) => refVideoCapacity('video', modelId),
    placeholder: 'https://…/move.mp4 or asset://…',
    urlHint: 'A public mp4 or mov URL the model can fetch, or an asset:// id from the Atlas Asset Library. 2–15 seconds each; Seedance reads 15 seconds across all clips.',
    fileHint: 'Upload a clip from disk. Works on the Fal models, which host it for you; the Atlas ones need a URL or an asset:// id.',
    example: 'match the camera move of @video1',
    use: 'borrow their motion, camera move or subject'
  }
};

/**
 * A reference's filename for a chip. References are paths or URLs, and a
 * signed URL carries a query string longer than the filename — show the file,
 * keep the whole thing in the tooltip.
 */
export function mediaRefLabel(ref) {
  const base = String(ref || '').split(/[?#]/)[0].split('/').pop().split('\\').pop();
  return base || ref;
}
