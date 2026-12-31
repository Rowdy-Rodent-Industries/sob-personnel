import assert from 'node:assert/strict';
import {normalize} from '../integration/sync-raidhelper.mjs';
const guild='123456789012345678', id='222222222222222222';
const event={id,serverId:guild,startTime:Math.floor(new Date('2027-01-02T18:00:00Z').getTime()/1000),signUps:[
  {userId:'333333333333333333',className:'Accepted'},
  {userId:'444444444444444444',className:'Absence'},
  {userId:'555555555555555555',className:'Tentative'}
]};
const a={event_id:id,date:'2027-01-02'};
const prior=normalize(event,a,guild,{},new Date('2027-01-02T17:00:00Z'));
assert.equal(prior.final,false);assert.deepEqual(prior.rows.map(x=>x.signup),['Signed up','Declined','Tentative']);
assert.equal(normalize(event,a,guild,{},new Date('2027-01-03T06:00:00Z')).final,true);
assert.throws(()=>normalize({...event,serverId:'666666666666666666'},a,guild),/guild ID/);
assert.throws(()=>normalize(event,{...a,date:'2027-01-03'},guild),/date/);
assert.throws(()=>normalize({...event,signUps:[{userId:'333333333333333333',className:'Unknown'}]},a,guild),/Unknown RSVP/);
assert.throws(()=>normalize({...event,signUps:[{userId:333333333333333333,className:'Accepted'}]},a,guild),/identity/);
assert.equal(normalize({...event,signUps:[{userId:'333333333333333333',className:'SOB attending'}]},a,guild,{'SOB attending':'Signed up'}).rows[0].signup,'Signed up');
console.log('PASS: date, guild, event ID, final snapshot timing, mapping, strict snowflakes and unknown statuses.');

const templates = {
  '2027-01-01': ['Control','Alor','Tome','Echo_Command','Echo_1','Echo_2','Echo_3','Echo_4','Charlie_Command','Charlie_1','Charlie_2','Charlie_3','Charlie_4','Warden','Unbilleted','Reservist','Late','Absence'],
  '2027-01-02': ['Control','Alor','Jaro','Zulu_Command','Zulu_1','Zulu_2','Zulu_3','Zulu_4','Alpha_Command','Alpha_1','Alpha_2','Alpha_3','Alpha_4','Warden','Reservist','Unbilleted','Late','Absence'],
  '2027-01-03': ['Control','Alor','Solus','Sierra_Command','Sierra_1','Sierra_2','Sierra_3','Sierra_4','Bravo_Command','Bravo_1','Bravo_2','Bravo_3','Bravo_4','Warden','Reservist','Unbilleted','Late','Absence']
};
for (const [date, labels] of Object.entries(templates)) {
  const day = {event_id:id,date};
  const raw = {...event,startTime:date+'T20:00:00Z',signUps:labels.map((label,index)=>({
    userId:String(333333333333333300n+BigInt(index)),
    status:'Accepted',
    className:':'+label+':'
  }))};
  const result = normalize(raw,day,guild);
  assert.deepEqual(result.rows.map(r=>r.signup),labels.map(label=>label==='Absence'?'Declined':'Signed up'));
}
const single = (signup,custom={}) => normalize({...event,signUps:[{userId:'333333333333333333',...signup}]},a,guild,custom).rows[0].signup;
for (const label of ['Zulu_Command','Zulu Command','ZuluCommand','<:Zulu_Command:123456789012345678>','<a:ZULU_COMMAND:123456789012345678>']) assert.equal(single({className:label}),'Signed up');
assert.equal(single({status:'Absent',className:'Bravo_1'}),'Declined');
assert.equal(single({status:1,className:'Echo_2'}),'Signed up');
assert.equal(single({status:'Late'}),'Signed up');
assert.equal(single({status:'No response'}),'No response');
assert.throws(()=>single({status:'Accepted',className:'Unknown'}),/Unknown RSVP/);
assert.throws(()=>single({status:'Unknown',className:'Alpha_1'}),/Unknown RSVP/);
assert.throws(()=>single({status:'No response',className:'Alpha_1'}),/Conflicting RSVP/);
assert.throws(()=>single({className:'Absence'},{Absence:'Signed up'}),/conflicts/);
console.log('PASS: all 54 template selections, emoji formatting, absence precedence, custom mapping safeguards and unknown-label handling.');

 // Regression: the actual v4 export uses status:'primary' even for absences.
 // Only template categories are reproduced here; fake IDs protect member privacy.
const observedFridayLabels = ['Reservist','Echo_3','Absence','Echo_2','Absence','Charlie_3','Charlie_Command','Control','Absence','Echo_3','Late','Absence','Absence','Tome','Unbilleted','Unbilleted','Echo_3','Charlie_4','Absence','Echo_3','Charlie_1','Absence','Reservist','Late','Absence','Absence','Warden','Echo_2','Charlie_1','Control','Unbilleted','Echo_1','Alor','Reservist','Charlie_3','Absence','Absence','Charlie_Command'];
const observedFriday = {...event,startTime:'2026-12-18T23:00:00Z',signUps:observedFridayLabels.map((className,index)=>({
  userId:String(333333333333333300n+BigInt(index)),status:'primary',className,cClassName:className,
  ...(className==='Late'?{specName:'Tome',cSpecName:'Tome'}:{})
}))};
const observedResult = normalize(observedFriday,{event_id:id,date:'2026-12-18'},guild,{},new Date('2026-12-31T12:00:00Z'));
assert.equal(observedResult.final,true);
assert.equal(observedResult.rows.length,38);
assert.equal(observedResult.rows.filter(r=>r.signup==='Declined').length,11);
assert.equal(observedResult.rows.filter(r=>r.signup==='Signed up').length,27);
assert.equal(single({status:'PRIMARY',className:'Absence'}),'Declined');
assert.throws(()=>single({status:'primary'}),/Unknown RSVP/);
assert.throws(()=>single({status:'primary',className:'Unknown'}),/Unknown RSVP/);
assert.throws(()=>single({status:'mystery',className:'Echo_1'}),/Unknown RSVP/);
console.log('PASS: observed Friday export shape (38 reactions; 27 signed up, 11 declined); no personal data used.');
