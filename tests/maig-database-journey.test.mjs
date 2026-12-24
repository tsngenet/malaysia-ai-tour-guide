import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('driver publishes, two guests join, trip closes and feedback stays private without fixture residue', async () => {
  const db = new PGlite();
  const root = new URL('../supabase/', import.meta.url);
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable as $$
        select nullif(current_setting('request.jwt.claims', true), '')::jsonb
      $$;
      create function auth.uid() returns uuid language sql stable as $$
        select (auth.jwt()->>'sub')::uuid
      $$;
      grant usage on schema auth to anon, authenticated;
    `);
    for (const name of readdirSync(new URL('migrations/', root)).filter(n => n.endsWith('.sql')).sort()) {
      await db.exec(readFileSync(new URL('migrations/' + name, root), 'utf8'));
    }
    const sql = readFileSync(new URL('tests/maig-journey.sql', root), 'utf8');
    for (let run = 0; run < 2; run++) {
      const result = await db.exec(sql);
      assert.equal(result.at(-1).rows[0].maig_database_journey, 'PASS');
      for (const table of ['auth.users', 'maig_tour_drafts', 'maig_tour_published', 'maig_trips', 'maig_members']) {
        assert.equal((await db.query('select count(*)::int as n from ' + table)).rows[0].n, 0, table);
      }
    }
  } finally {
    await db.close();
  }
});
