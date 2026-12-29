// Demo data only. Never place real member information or secrets in this file.
window.SOB_DEMO = {
 members:[
 ['Atlas','Major','Brigade HQ','Brigade Commander','Active','S-1 · Personnel'],
 ['Echo','First Lieutenant','Alpha Company / 1st Platoon','Platoon Leader','Active','S-3 · Operations'],
 ['Vex','First Lieutenant','Alpha Company / 2nd Platoon','Platoon Leader','Active',''],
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
 ].map((m,i)=>({id:String(1001+i),name:m[0],rank:m[1],unit:m[2],billet:m[3],status:m[4],shop:m[5],joined:['2024-01-15','2025-05-15','2025-10-15','2026-04-15'][i]||'2026-01-15',training:i===0?['Basic Training','Leadership','Advanced Medical','Radio Communications']:i%3===0?['Basic Training','Advanced Medical']:['Basic Training'],awards:i===0?['Republic Cross','Campaign Medal','Ribbon of Leadership']:i%4===0?['Campaign Medal']:[],exams:i===0?['Leadership Examination','Commando Exam']:i%3===0?['Leadership Examination']:[]})),
 operations:[{id:'nightfall',name:'Operation Nightfall',date:'2026-12-19'},{id:'sentinel',name:'Operation Sentinel',date:'2026-12-12'},{id:'vanguard',name:'Operation Vanguard',date:'2026-12-05'}],
 shops:[['S-1','Personnel','Service records, billeting and membership'],['S-2','Intelligence','Mission intelligence and briefings'],['S-3','Operations','Operation planning and coordination'],['S-4','Logistics','Equipment and logistics'],['S-6','Communications','Technical systems and communications'],['S-7','Training','Qualifications and examinations']]
};
window.SOB_DEMO.attendance=window.SOB_DEMO.operations.flatMap((op,j)=>window.SOB_DEMO.members.map((m,i)=>({operation:op.id,member:m.id,signup:i%5===j?'Tentative':i%7===j?'Not signed up':'Accepted',result:i%6===j?'Absent':i%7===j?'Excused':'Present'})));
window.SOB_DEMO.scores=window.SOB_DEMO.operations.flatMap((op,j)=>window.SOB_DEMO.members.filter((m,i)=>i%6!==j).map((m,i)=>({operation:op.id,member:m.id,enemies:(i*7+j*3)%22+3,vehicles:(i+j)%5,revives:m.billet==='Medic'?5+j:(i+j)%3})));

// Authorized rank, specialization and award choices supplied by SOB.
// Elements, billets, capacities, training and other exams are still illustrative.
// Capacity describes authorized billets in each exact element, not attendance or activity.
window.SOB_DEMO.elements=[
 {name:'Brigade HQ',capacity:3},
 {name:'Alpha Company / 1st Platoon',capacity:6},
 {name:'Alpha Company / 2nd Platoon',capacity:6},
 {name:'Bravo Company / 1st Platoon',capacity:6},
 {name:'Bravo Company / 2nd Platoon',capacity:6},
 {name:'ARC Detachment',capacity:5},
 {name:'Support Detachment',capacity:5}
];
window.SOB_DEMO.rankGroups=[
 {name:'Standard',values:['Recruit','Trooper','Senior Trooper','Veteran Trooper','Specialist']},
 {name:'Leadership',values:['Lance Corporal','Corporal','Sergeant','Sergeant Major','First Sergeant','First Lieutenant','Director','Second Lieutenant','Captain','Major','Brigade Commander']},
 {name:'Warrant Officer',values:['WO1','WO2','WO3','WO4','WOC']}
];
window.SOB_DEMO.awardGroups=[
 {name:'Support awards',values:[
  'Republic Cross','Vode An Ribbon','Ribbon of Recruitment','Ribbon of Instruction','Game Master Ribbon',"Mission Maker's Crest",'Armorers Ribbon','Medal of Technical Innovation'
 ]},
 {name:'Performance awards',values:[
  'Order of the Gundark','Order of the Nexu','Order of the Mykal','Order of the Banshee','Order of the Rancor',
  'Distinguished Commando Medal','Distinguished ARC Medal','Distinguished JumpTrooper Medal','Distinguished Pilot Medal','Distinguished Ground Support Medal','Ribbon of Leadership','Medical Corps Ribbon',
  "Demolitionist's Ribbon","Marksman's Ribbon","Breacher's Ribbon",'Advanced Weapons Ribbon',"Launcher Specialist's Ribbon","Technician's Ribbon",'Ribbon of Air Superiority','Ribbon of Ground Superiority','Ribbon of Detachment Support','Ribbon of Reconnaissance','Ribbon of Enforcement','Ribbon of the Eclipse','The Bastion Ribbon'
 ]},
 {name:'Operational awards',values:[
  'Brigade Battle Honour','Company Battle Honour','66th Order Medal','Medallion of Honour','Campaign Medal',"Chancellor's Ribbon",'Omega Ribbon','Twilight Ribbon','The Black Band','Brigade Xenozoology Badge','Brigade Space Cadet Badge',"Greedo's Mark"
 ]}
];
window.SOB_DEMO.serviceStarLevels=[
 {name:'Platinum Service Star',months:24,tier:'platinum'},
 {name:'Gold Service Star',months:18,tier:'gold'},
 {name:'Silver Service Star',months:12,tier:'silver'},
 {name:'Bronze Service Star',months:6,tier:'bronze'}
];
window.SOB_DEMO.catalogs={
 ranks:window.SOB_DEMO.rankGroups.flatMap(g=>g.values),
 billets:['Unbilleted','Brigade Commander','Executive Officer','Company Commander','Company Executive Officer','Platoon Leader','Platoon Sergeant','Squad Leader','Assistant Squad Leader','Team Leader','Rifleman','Medic','Recon Specialist','Radio Operator','Engineer','Pilot'],
 specializations:['Trooper','ARC','RC','JT'],
 training:['Basic Training','Leadership','Advanced Medical','Radio Communications','Weapons Qualification','Reconnaissance','Engineering','Flight Training'],
 exams:['Basic Training Examination','Leadership Examination','Medical Examination','Communications Examination','Reconnaissance Examination','Commando Exam'],
 awards:window.SOB_DEMO.awardGroups.flatMap(g=>g.values)
};
window.SOB_DEMO.members.forEach((m,i)=>{
 m.specialization=i===0?'RC':m.unit==='ARC Detachment'?'ARC':i===6?'JT':'Trooper';
 m.commandoNumber=i===0?'0042':'';
 m.shops=m.shop?[m.shop]:[];
 delete m.shop;
});
