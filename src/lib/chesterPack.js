const ids = {
  'batu-caves': 'Batu Caves',
  'merdeka-square': 'Dataran Merdeka',
  'petronas-twin-towers': 'Petronas Twin Towers',
};
const aliases = new Map([
  ['national palace', 'Istana Negara'],
  ['national mosque', 'Masjid Negara'],
  ['national mosque of malaysia', 'Masjid Negara'],
  ['kuala lumpur railway station', 'Old Railway Station'],
  ['kl old railway station', 'Old Railway Station'],
  ['jalan petaling', 'Petaling Street'],
  ['petaling street / chinatown', 'Petaling Street'],
  ['merdeka square', 'Dataran Merdeka'],
  ['bangunan sultan abdul samad', 'Sultan Abdul Samad Building'],
  ['kl tower', 'Menara Kuala Lumpur'],
  ['kuala lumpur tower', 'Menara Kuala Lumpur'],
]);

export function matchChester(stops, tracks) {
  const names = new Map(tracks.filter((t) => t.kind === 'arrival').map((t) => [t.name.toLowerCase(), t]));
  const matches = stops.map((stop) => {
    if (stop.poiRef && stop.poiRef.sourceStatus !== 'approved') return null;
    const title = stop.attractionId
      ? Object.hasOwn(ids, stop.attractionId)
        ? ids[stop.attractionId]
        : ''
      : stop.title?.en || stop.poiRef?.name?.en;
    const key = title?.trim().toLowerCase();
    return names.get(aliases.get(key)?.toLowerCase() || key) || null;
  });
  // Never guess between repeated visits. Manual selections take priority.
  return matches.map((t) => (t && matches.indexOf(t) === matches.lastIndexOf(t) ? t : null));
}

export function tripMessages(tracks, matches) {
  if (!matches.some(Boolean)) return [];
  return tracks.filter(
    (t) => t.kind === 'announcement' && (t.name !== 'Welcome' || matches[0]?.name === 'Batu Caves'),
  );
}
