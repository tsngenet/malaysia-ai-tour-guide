// The supported private archive is read on this device only. Validate the entire
// file before touching compressed data. No general ZIP extraction or remote URLs.
const ZIP_SHA = '0cb06d20d035fcadb0bcecb85fde9d10e5b928914da70095bc7c137c443e3657';
const invalid = () => Error('Choose the original MAIG-KL-Chester.zip download.');
export async function readChesterPack(file) {
  if (file.size !== 5280786) throw invalid();
  const bytes = await file.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== ZIP_SHA) throw invalid();
  const zip = new DataView(bytes),
    files = new Map();
  // The signed-off ZIP uses ordinary local headers with explicit sizes.
  for (let pos = 0; zip.getUint32(pos, true) === 0x04034b50; ) {
    const size = zip.getUint32(pos + 18, true);
    const len = zip.getUint16(pos + 26, true);
    const begin = pos + 30 + len + zip.getUint16(pos + 28, true);
    const path = new TextDecoder().decode(new Uint8Array(bytes, pos + 30, len));
    if (path === 'tracks.json' || path.startsWith('Playback/')) {
      const stream = new Blob([bytes.slice(begin, begin + size)]).stream();
      const raw = await new Response(stream.pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      files.set(path, raw);
    }
    pos = begin + size;
  }
  const { tracks } = JSON.parse(await files.get('tracks.json').text());
  if (tracks.length !== 13) throw invalid();
  return tracks.map(({ name, kind, english, playback }) => {
    const blob = files.get(playback);
    if (!blob?.size) throw invalid();
    const clip = new File([blob], playback.split('/').pop(), { type: 'audio/mpeg' });
    return { name, kind, english, clip };
  });
}
