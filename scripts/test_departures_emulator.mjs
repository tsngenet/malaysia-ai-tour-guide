import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import {
  doc,
  writeBatch,
  setDoc,
  updateDoc,
  getDocFromServer,
  serverTimestamp,
  Timestamp,
  onSnapshot
} from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-departures',
  firestore: {
    host: '127.0.0.1',
    port: 8080,
    rules: readFileSync('firestore.rules', 'utf8')
  }
});

const subscriptions = [];

try {
  const start = Date.now();
  const futureExpiry = Timestamp.fromMillis(Date.now() + 24 * 3600 * 1000);

  // 1. 10 simultaneous driver sessions (with agency on van 0)
  const vans = await Promise.all(
    Array.from({ length: 10 }, async (_, i) => {
      const driver = 'driver' + i;
      const sid = 'trip' + i;
      const invite = 'inv' + i;
      const claims = i === 0
        ? { firebase: { sign_in_provider: 'password' }, agencyId: 'agency-kl', agencyName: 'KL Heritage Tours' }
        : { firebase: { sign_in_provider: 'password' } };
      const db = env.authenticatedContext(driver, claims).firestore();
      const ref = doc(db, 'departures', sid);
      const batch = writeBatch(db);
      batch.set(ref, {
        driver,
        status: 'active',
        index: 0,
        count: 2,
        started: serverTimestamp(),
        agencyId: i === 0 ? 'agency-kl' : '',
        agency: i === 0 ? 'KL Heritage Tours' : 'MAIG',
        form: ''
      });
      batch.set(doc(ref, 'route', 'snapshot'), {
        title: `Tour ${i}`,
        stops: [{ title: 'Stop A' }, { title: 'Stop B' }]
      });
      batch.set(doc(db, 'departureInvites', invite), { sessionId: sid, expiresAt: futureExpiry });
      batch.set(doc(db, 'driverDepartures', driver), { sessionId: sid, invite });
      await batch.commit();
      return { db, ref, sid, invite, driver };
    })
  );

  // 2. 5 passengers per session = 50 passengers + 10 drivers = 60 concurrent users
  const passengers = await Promise.all(
    Array.from({ length: 50 }, async (_, i) => {
      const van = vans[Math.floor(i / 5)];
      const uid = 'guest' + i;
      const db = env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
      const ref = doc(db, 'departures', van.sid);
      await setDoc(doc(ref, 'members', uid), { invite: van.invite, joined: serverTimestamp() });
      assert((await getDocFromServer(doc(ref, 'route', 'snapshot'))).exists());
      return { db, ref, uid, van };
    })
  );

  // 3. Real-time broadcasts across all 50 passengers (van 0 ends, vans 1..9 advance to index 1)
  const updates = passengers.map(({ ref }, i) =>
    new Promise((resolve, reject) => {
      const target = i < 5 ? 'ended' : 'active';
      subscriptions.push(
        onSnapshot(
          ref,
          (s) => {
            if (s.data()?.status === target && (i < 5 || s.data().index === 1)) resolve();
          },
          reject
        )
      );
    })
  );

  await Promise.all(
    vans.map((v, i) => updateDoc(v.ref, i ? { index: 1 } : { status: 'ended', ended: serverTimestamp() }))
  );

  const timeout = AbortSignal.timeout(30000);
  await Promise.race([
    Promise.all(updates),
    new Promise((_, reject) => timeout.addEventListener('abort', () => reject(Error('Update timeout'))))
  ]);

  // 4. Passenger reconnection on active session (van 1, passenger 5)
  const reconnecting = passengers[5];
  const reconnTrip = await getDocFromServer(reconnecting.ref);
  assert.equal(reconnTrip.data().status, 'active');
  assert.equal(reconnTrip.data().index, 1);
  assert((await getDocFromServer(doc(reconnecting.ref, 'route', 'snapshot'))).exists());

  // 5. Expired invite link enforcement
  const expiredInviteId = 'inv-expired-1';
  const driver1 = vans[1];
  await setDoc(doc(driver1.db, 'departureInvites', expiredInviteId), {
    sessionId: driver1.sid,
    expiresAt: Timestamp.fromMillis(Date.now() - 60000)
  });
  const lateGuestDb = env
    .authenticatedContext('lateGuest', { firebase: { sign_in_provider: 'anonymous' } })
    .firestore();
  await assertFails(
    setDoc(doc(lateGuestDb, 'departures', driver1.sid, 'members', 'lateGuest'), {
      invite: expiredInviteId,
      joined: serverTimestamp()
    })
  );

  // 6. Ended session isolation & unauthorised access attempts
  const p = passengers[0];
  await assertFails(getDocFromServer(doc(p.ref, 'route', 'snapshot')));
  await assertFails(getDocFromServer(doc(p.db, 'departures', vans[1].sid)));
  await assertFails(updateDoc(doc(p.db, 'departures', vans[1].sid), { index: 0 }));

  // 7. Post-trip feedback: driver rating, journey rating, attraction feedback, verbatim comment, agency forwarding
  const rating = doc(p.ref, 'ratings', p.uid);
  const agencyResp = doc(p.db, 'agencyFeedback', 'agency-kl', 'responses', `${p.van.sid}_${p.uid}`);
  const feedbackPayload = {
    stars: 4,
    journeyStars: 5,
    attractionFeedback: [{ stopIndex: 0, stopTitle: 'Stop A', rating: 5, note: 'Great view' }],
    comment: '  Original words.  ',
    submitted: serverTimestamp()
  };

  // Tampered agency comment must fail
  await assertFails(
    (() => {
      const badBatch = writeBatch(p.db);
      badBatch.set(rating, feedbackPayload);
      badBatch.set(agencyResp, {
        ...feedbackPayload,
        comment: 'Rewritten by AI',
        sessionId: p.van.sid,
        passenger: p.uid,
        driver: p.van.driver
      });
      return badBatch.commit();
    })()
  );

  // Valid verbatim batch succeeds
  const goodBatch = writeBatch(p.db);
  goodBatch.set(rating, feedbackPayload);
  goodBatch.set(agencyResp, {
    ...feedbackPayload,
    sessionId: p.van.sid,
    passenger: p.uid,
    driver: p.van.driver
  });
  await goodBatch.commit();

  assert.equal((await getDocFromServer(rating)).data().comment, '  Original words.  ');

  // Immutable feedback & agency reviewer access check
  await assertFails(updateDoc(rating, { stars: 5 }));
  await assertFails(updateDoc(doc(vans[0].ref, 'ratings', p.uid), { comment: 'Edited' }));
  await assertFails(getDocFromServer(agencyResp)); // passenger cannot read agencyFeedback

  const reviewerDb = env
    .authenticatedContext('reviewer1', {
      firebase: { sign_in_provider: 'password' },
      agencyId: 'agency-kl',
      agencyReviewer: true
    })
    .firestore();
  const revDoc = await getDocFromServer(doc(reviewerDb, 'agencyFeedback', 'agency-kl', 'responses', `${p.van.sid}_${p.uid}`));
  assert.equal(revDoc.data().comment, '  Original words.  ');

  console.log(
    'PASS: 10 drivers, 50 passengers (60 concurrent), reconnection, expired link, isolation, verbatim agency feedback. Elapsed ms:',
    Date.now() - start
  );
} finally {
  subscriptions.forEach((unsub) => unsub());
  await env.cleanup();
}
