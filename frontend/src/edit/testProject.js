// Test fixture helper for the edit suites.
//
// The timeline tests describe a shot list the short way — a shot "has" a
// video path, a still path, an audio path — because that is what makes a test
// readable. The edit modules read v2 records. This turns the one into the
// other with ids a test can predict:
//
//   media id   m:<path>
//   take id    t:<shotId>:<path>
//
// so `mediaId('assets/a.mp4')` and `takeId('sh1', 'assets/a.mp4')` name the
// records without looking them up. Not used outside tests.

const VIDEO = /\.(mp4|mov|webm|mkv|m4v)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

export const mediaId = (path) => `m:${path}`;
export const takeId = (shotId, path) => `t:${shotId}:${path}`;

const kindOf = (path) => (VIDEO.test(path) ? 'video' : AUDIO.test(path) ? 'audio' : 'image');
const baseName = (path) => String(path).split('/').pop();

/**
 * Build `{ scenes, takes, media }` from a path-based shot list.
 *
 * Each shot's `selectedVideo` / `selectedImage` becomes a take it owns and
 * selects; `lipSyncAudio` becomes media. `extraPaths` are filed as media with
 * nothing pointing at them (bin files, a take about to be selected). Passing
 * `base` keeps that project's takes and media too, which is how a test models
 * a shot that moved on to a new take while the old one is still on record.
 */
export function projectOf(shotList, extraPaths = [], base = null) {
  const media = { ...(base?.media || {}) };
  const takes = { ...(base?.takes || {}) };
  const file = (path, kind = kindOf(path)) => {
    const id = mediaId(path);
    if (!media[id]) media[id] = { id, path, kind, name: baseName(path) };
    return id;
  };

  const scenes = (shotList || []).map(scene => ({
    ...scene,
    shots: (scene.shots || []).map(shot => {
      const { selectedVideo, selectedImage, lipSyncAudio, ...rest } = shot;
      const selection = { image: null, video: null };
      for (const [kind, path] of [['video', selectedVideo], ['image', selectedImage]]) {
        if (!path) continue;
        const id = takeId(shot.id, path);
        takes[id] = { id, kind, owner: { shotId: shot.id }, mediaId: file(path, kind), annotations: { name: '' } };
        selection[kind] = id;
      }
      return { ...rest, selection, lipSyncAudio: lipSyncAudio ? file(lipSyncAudio, 'audio') : null };
    })
  }));

  extraPaths.forEach(path => file(path));
  return { scenes, takes, media };
}

/** Re-key a `{ path: probe }` table by media id, the way `edit.durations` is keyed. */
export const byMedia = (durations) => Object.fromEntries(
  Object.entries(durations).map(([path, probe]) => [mediaId(path), probe])
);

/** The shot a test clip belongs to, read off its source without a project. */
export const shotOf = (clip) => clip?.source?.shotId ?? clip?.source?.takeId?.split(':')[1] ?? null;
