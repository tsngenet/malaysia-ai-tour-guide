import test from 'node:test';
import assert from 'node:assert/strict';
import {recordedTourContext,plannedTourContext,answerItineraryQuestion} from '../src/lib/itineraryAssistant.js';
import {createRecorderSession,recordArrival,skipRecorderStop} from '../src/lib/driverRecorder.js';
import {getRouteTemplateById} from '../src/data/routeTemplates.js';
const t=getRouteTemplateById('tpl-ipoh-driver-pilot'),tour={...t,startTime:t.defaultStartTime};
const now=Date.parse('2026-11-28T02:30:00Z');
test('recorded tour assistant uses local arrival progress and known durations',()=>{
 const s=createRecorderSession('test',tour,now),ctx=recordedTourContext(s,now);
 assert.equal(ctx.finish,'16:15');assert.match(answerItineraryQuestion('Next stop',ctx),/Kellie/);
 const arrived=recordArrival(s,null,now);
 assert.match(answerItineraryQuestion('Next stop',recordedTourContext(arrived,now)),/Tasik Cermin/);
 assert.match(answerItineraryQuestion('预计结束时间',ctx,'zh'),/16:15/);
 assert.equal(answerItineraryQuestion('Is the museum free?',ctx),null);
});
test('closing conflict is detected from later actual start; skipped origin becomes tentative',()=>{
 const s=createRecorderSession('test',tour,now);
 const late=recordedTourContext(s,now+3600000);
 assert.match(answerItineraryQuestion('Closing risks',late),/Perak Cave|Perak Tong/);
 const skipped=skipRecorderStop(s,now);
 assert.equal(recordedTourContext(skipped,now).uncertain,true);
});
test('passenger plan has no recorder notes or actual location',()=>{
 const ctx=plannedTourContext(tour,tour.stops[0]);
 assert.match(answerItineraryQuestion('next stop',ctx),/Tasik Cermin/);
 assert.match(answerItineraryQuestion('estimated finish',ctx),/published plan/);
 assert.match(answerItineraryQuestion('closing times',ctx),/No closing times/);
 assert.equal(answerItineraryQuestion('tell me the history',ctx),null);
});

import {generateGroundedAnswer} from '../src/lib/guideQAFallback.js';
test('Perak Tong cave is not incorrectly identified as Batu Caves',()=>{
 const answer=generateGroundedAnswer({question:'What should I wear at this cave temple?',placeName:'Perak Tong Cave Temple'});
 assert.doesNotMatch(answer,/Batu Caves|272/);
});
