import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cases } from '../.qa/lib/acceptance-cases.mjs';
import { writeAcceptanceReport } from '../.qa/lib/acceptance-report.mjs';
test('acceptance gate has 60 unique required cases and refuses partial passes',()=>{
  assert.equal(cases.length,60);
  assert.equal(new Set(cases.map(x=>x.id)).size,60);
  const dir=mkdtempSync(join(tmpdir(),'maig-acceptance-'));
  try {
    const partial=writeAcceptanceReport(dir,{base:'https://maig-staging.pages.dev'},cases,new Map([['G1',{status:'PASS'}]]));
    assert.deepEqual(partial.counts,{PASS:1,FAIL:0,BLOCKED:59});
    assert.equal(partial.releaseReady,false);
    const full=writeAcceptanceReport(dir,{base:'https://maig-staging.pages.dev'},cases,new Map(cases.map(x=>[x.id,{status:'PASS'}])));
    assert.equal(full.releaseReady,true);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
