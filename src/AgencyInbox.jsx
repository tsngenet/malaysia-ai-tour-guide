import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, orderBy, query, startAfter } from 'firebase/firestore';
import { auth, db } from './lib/firebase.js';

export function AgencyInbox() {
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function load(after) {
    setBusy(true);
    try {
      await auth.authStateReady();
      const claims = await auth.currentUser?.getIdTokenResult();
      if (!claims?.claims.agencyId || claims.claims.agencyReviewer !== true) {
        throw Error('Sign in with your agency reviewer account.');
      }
      const constraints = [orderBy('submitted', 'desc')];
      if (after) constraints.push(startAfter(after));
      constraints.push(limit(25));
      const page = await getDocs(
        query(collection(db, 'agencyFeedback', claims.claims.agencyId, 'responses'), ...constraints)
      );
      setRows((prev) => [...(after ? prev : []), ...page.docs.map((d) => ({ id: d.id, ...d.data() }))]);
      setCursor(page.size === 25 ? page.docs.at(-1) : null);
      if (!after && page.empty) setMessage('No passenger feedback yet.');
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    load(null);
  }, []);

  return (
    <main>
      <header className="passenger-header">
        <span className="brand-title">Malaysia AI Interactive Guide (MAIG)</span>
      </header>
      <h1>Passenger feedback</h1>
      {message && <p>{message}</p>}
      {rows.map((r) => (
        <article key={r.id} className="feedback-card">
          <h2>
            Driver: {r.stars} / 5
            {r.journeyStars ? ` · Journey: ${r.journeyStars} / 5` : ''}
          </h2>
          <p className="trip-meta">
            Departure {r.sessionId} · Driver {r.driver}
          </p>
          {r.comment && <p style={{ whiteSpace: 'pre-wrap' }}>{r.comment}</p>}
          {Array.isArray(r.attractionFeedback) && r.attractionFeedback.length > 0 && (
            <ul>
              {r.attractionFeedback.map((af, idx) => (
                <li key={idx}>
                  <strong>{af.stopTitle || `Stop ${idx + 1}`}</strong>
                  {af.rating ? ` (${af.rating}/5)` : ''}
                  {af.note ? `: ${af.note}` : ''}
                </li>
              ))}
            </ul>
          )}
        </article>
      ))}
      {cursor && (
        <button disabled={busy} onClick={() => load(cursor)}>
          More responses
        </button>
      )}
    </main>
  );
}
