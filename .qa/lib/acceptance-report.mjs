import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export function writeAcceptanceReport(dir, metadata, cases, outcomes) {
  const results = cases.map(({id,name}) => ({id,name,...(outcomes.get(id) || {
    status:'BLOCKED', detail:'Requires implementation and isolated staging fixtures; not run.'
  })}));
  const counts = {PASS:0,FAIL:0,BLOCKED:0};
  for (const r of results) {
    if (!Object.hasOwn(counts,r.status)) throw Error('Invalid QA outcome');
    counts[r.status]++;
  }
  const releaseReady = results.length === 60 && counts.PASS === 60;
  const report = {...metadata, counts, releaseReady, results};
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'results.json'), JSON.stringify(report,null,2)+'\n');
  writeFileSync(join(dir,'acceptance-report.md'), [
    '# MAIG Cloudflare acceptance', '', `Target: ${metadata.base}`, '',
    `PASS ${counts.PASS} · FAIL ${counts.FAIL} · BLOCKED ${counts.BLOCKED}`,
    `Release ready: ${releaseReady ? 'YES' : 'NO'}`, '',
    ...results.map(r=>`- ${r.status} ${r.id}: ${r.name} — ${r.detail || ''}`)
  ].join('\n')+'\n');
  return report;
}
