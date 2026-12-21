import React, { useEffect, useState, useRef } from 'react';
import { readChesterPack } from '../lib/chesterArchive.js';
import { matchChester } from '../lib/chesterPack.js';

export function ChesterPack({ tracks, onChange, stops, loadRoute }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [url, setUrl] = useState('');
  const track = tracks[index];
  const count = matchChester(stops, tracks).filter(Boolean).length;
  const active = useRef(0);
  useEffect(
    () => () => {
      active.current++;
    },
    [],
  );
  useEffect(() => {
    if (!track) {
      setUrl('');
      return;
    }
    const audio = URL.createObjectURL(track.clip);
    setUrl(audio);
    return () => URL.revokeObjectURL(audio);
  }, [track]);
  async function choose(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    setError('');
    setBusy(true);
    const ticket = ++active.current;
    try {
      const pack = await readChesterPack(file);
      if (active.current === ticket) {
        setIndex(0);
        onChange(pack);
      }
    } catch (e) {
      if (active.current === ticket)
        setError(e instanceof TypeError ? 'Use an up-to-date browser to open the ZIP.' : e.message);
    } finally {
      if (active.current === ticket) setBusy(false);
    }
  }
  return (
    <details className="kl-pack" open={location.hash === '#/operator/chester' || undefined}>
      <summary>KL narration · Chester in Cantonese</summary>
      {!track ? (
        <>
          <p>
            Choose MAIG-KL-Chester.zip to listen on this device. Sign in and attach the recordings at
            Passenger departure to share them with your trip.
          </p>
          <input
            aria-label="Choose Chester ZIP"
            type="file"
            accept=".zip,application/zip"
            onChange={choose}
            disabled={busy}
          />
          {busy && <p role="status">Checking the recordings…</p>}
        </>
      ) : (
        <>
          <p role="status">13 recordings ready · {count} of 10 attractions matched</p>
          <select
            aria-label="Preview recording"
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
          >
            {tracks.map((t, i) => (
              <option key={t.name} value={i}>
                {i + 1}. {t.name}
              </option>
            ))}
          </select>
          {url && <audio key={url} aria-label="Cantonese preview" controls src={url} preload="metadata" />}
          <p>{track.english}</p>
          <div className="day-tools">
            <button type="button" className="btn-secondary" onClick={loadRoute}>
              Load 10 KL stops
            </button>
            <button type="button" className="btn-subtle" onClick={() => onChange([])}>
              Remove audio
            </button>
          </div>
          <p>
            Loading the KL route replaces the unsaved itinerary. You can also keep this itinerary and use only
            the matching stops.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
