// Demo data only. Never place real member information or secrets in this file.
window.SOB_DEMO = {
 members:[
 ['Atlas','Major','Brigade HQ','Brigade Commander','Active','S-1 · Personnel'],
 ['Echo','Lieutenant','Alpha Company / 1st Platoon','Platoon Leader','Active','S-3 · Operations'],
 ['Vex','Lieutenant','Alpha Company / 2nd Platoon','Platoon Leader','Active',''],
 ['Cipher','Sergeant','Bravo Company / 1st Platoon','Squad Leader','Active','S-4 · Logistics'],
 ['Warden','Sergeant','Bravo Company / 2nd Platoon','Squad Leader','Active',''],
 ['Rook','Sergeant','ARC Detachment','Squad Leader','Active','S-7 · Training'],
 ['Nova','Sergeant','Support Detachment','Squad Leader','Active',''],
 ['Flint','Lance Corporal','Alpha Company / 1st Platoon','Rifleman','Active',''],
 ['Sable','Corporal','Alpha Company / 2nd Platoon','Medic','Active',''],
 ['Havoc','Corporal','ARC Detachment','Recon Specialist','Active',''],
 ['Cinder','Trooper','Bravo Company / 1st Platoon','Rifleman','Active',''],
 ['Dax','Trooper','Bravo Company / 2nd Platoon','Medic','Leave',''],
 ['Relay','Trooper','ARC Detachment','Radio Operator','Active',''],
 ['Mantis','Trooper','Support Detachment','Engineer','Reserve',''],
 ['Vale','Trooper','Alpha Company / 1st Platoon','Rifleman','Active',''],
 ['Pike','Trooper','Bravo Company / 1st Platoon','Rifleman','Active','']
 ].map((m,i)=>({id:'CT-'+(1001+i),name:m[0],rank:m[1],unit:m[2],billet:m[3],status:m[4],shop:m[5],joined:'2026-01-15',training:i===0?['Basic Training','Leadership','Advanced Medical','Radio Communications']:i%3===0?['Basic Training','Advanced Medical']:['Basic Training'],awards:i===0?['Meritorious Service','Campaign Ribbon']:i%4===0?['Campaign Ribbon']:[],exams:i%3===0?['Leadership Examination']:[]})),
 operations:[{id:'nightfall',name:'Operation Nightfall',date:'2026-12-19'},{id:'sentinel',name:'Operation Sentinel',date:'2026-12-12'},{id:'vanguard',name:'Operation Vanguard',date:'2026-12-05'}],
 shops:[['S-1','Personnel','Service records, billeting and membership'],['S-2','Intelligence','Mission intelligence and briefings'],['S-3','Operations','Operation planning and coordination'],['S-4','Logistics','Equipment and logistics'],['S-6','Communications','Technical systems and communications'],['S-7','Training','Qualifications and examinations']]
};
window.SOB_DEMO.attendance=window.SOB_DEMO.operations.flatMap((op,j)=>window.SOB_DEMO.members.map((m,i)=>({operation:op.id,member:m.id,signup:i%5===j?'Tentative':i%7===j?'Not signed up':'Accepted',result:i%6===j?'Absent':i%7===j?'Excused':'Present'})));
window.SOB_DEMO.scores=window.SOB_DEMO.operations.flatMap((op,j)=>window.SOB_DEMO.members.filter((m,i)=>i%6!==j).map((m,i)=>({operation:op.id,member:m.id,enemies:(i*7+j*3)%22+3,vehicles:(i+j)%5,revives:m.billet==='Medic'?5+j:(i+j)%3})));
