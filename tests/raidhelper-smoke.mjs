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
