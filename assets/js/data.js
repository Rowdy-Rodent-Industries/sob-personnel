// Demo data only. Never place real member information or secrets in this file.
window.SOB_DEMO = {
    // Fictional names and ranks for the frontend preview.
    members: [
        ['Atlas', 'Major', 'Active'],
        ['Echo', 'First Lieutenant', 'Active'],
        ['Vex', 'First Lieutenant', 'Active'],
        ['Cipher', 'Sergeant', 'Active'],
        ['Warden', 'Sergeant', 'Active'],
        ['Rook', 'Sergeant', 'Active'],
        ['Nova', 'Sergeant', 'Active'],
        ['Flint', 'Lance Corporal', 'Active'],
        ['Sable', 'Corporal', 'Active'],
        ['Havoc', 'Corporal', 'Active'],
        ['Cinder', 'Trooper', 'Active'],
        ['Dax', 'Trooper', 'Leave'],
        ['Relay', 'Trooper', 'Active'],
        ['Mantis', 'Trooper', 'Reserve'],
        ['Vale', 'Trooper', 'Active'],
        ['Pike', 'Trooper', 'Active']
    ].map(([name, rank, status], i) => ({
        id: String(1001 + i),
        name,
        rank,
        status,
        joined: ['2024-01-15', '2025-05-15', '2025-10-15', '2026-04-15'][i] || '2026-01-15',
        awards: i === 0
            ? ['Republic Cross', 'Campaign Medal', 'Ribbon of Leadership']
            : i % 4 === 0 ? ['Campaign Medal'] : []
    })),
    operations: [
        { id: 'nightfall', name: 'Sunday · 2026-12-20', date: '2026-12-20' },
        { id: 'sentinel', name: 'Saturday · 2026-12-19', date: '2026-12-19' },
        { id: 'vanguard', name: 'Friday · 2026-12-18', date: '2026-12-18' }
    ]
};

// Official organizational structure; CO and XO are distinct platoon HQ seats.
// Company HQ has exactly one CO and one XO seat.
window.SOB_DEMO.companies = [
    { name: 'Arca Company', operationDay: 'Saturday', platoons: ['Alpha', 'Zulu'] },
    { name: 'Grey Company', operationDay: 'Sunday', platoons: ['Sierra', 'Bravo'] },
    { name: 'Kilo Company', operationDay: 'Friday', platoons: ['Echo', 'Charlie'] }
];

// Each element is a leaf that can hold personnel. Slot groups with
// multiple allowed billets share the same limit.
const brigadeSlots = [
    'Brigade Commander', 'Brigade XO', 'Brigade NCOIC',
    'Brigade S-Shop Commander', 'Brigade Advisor'
].map(billet => ({ count: 1, billets: [billet] }));

window.SOB_DEMO.elements = [
    { name: 'Brigade HQ', capacity: 5, slots: brigadeSlots },
    // The overall Warden command is separate from the three company sections.
    { name: 'Warden HQ', capacity: 2, slots: [
        { count: 1, billets: ['Warden CO'] },
        { count: 1, billets: ['Warden XO'] }
    ] },
    ...window.SOB_DEMO.companies.flatMap(company => [
        { name: company.name + ' / Company HQ', capacity: 2, slots: [
            { count: 1, billets: ['Company CO'] },
            { count: 1, billets: ['Company XO'] }
        ] },
        ...company.platoons.flatMap(platoon => {
            const path = company.name + ' / ' + platoon + ' Platoon';
            return [
                {
                    name: path,
                    capacity: 2,
                    slots: [{ count: 1, billets: ['Platoon CO'] }, { count: 1, billets: ['Platoon XO'] }]
                },
                ...Array.from({ length: 4 }, (_, index) => ({
                    name: path + ' / Squad ' + (index + 1),
                    capacity: 4,
                    slots: [
                        { count: 1, billets: ['Squad Lead'] },
                        { count: 1, billets: ['2IC'] },
                        { count: 2, billets: ['Trooper'] }
                    ]
                }))
            ];
        }),
        {
            name: company.name + ' / Warden',
            capacity: 10,
            slots: [
                { count: 1, billets: ['Section Lead'] },
                { count: 1, billets: ['2IC'] },
                { count: 1, billets: ['3IC'] },
                { count: 7, billets: ['Trooper'] }
            ]
        }
    ])
];

window.SOB_DEMO.trainingGroups = [
    { name: 'Basic Training', values: ['Basic Training 1', 'Basic Training 2'] },
    { name: 'Core', values: ['Medical', 'Demolitions', 'Assault', 'Insertions', 'Recon', 'Technician', 'RTO'] },
    { name: 'Specialization', values: ['Commando', 'ARC', 'Jumptrooper', 'VCT'] },
    { name: 'Detachment', values: ['Detachment', 'Pilot Training Phase 1', 'Pilot Training Phase 2', 'Fixed Wing'] },
    { name: 'Leadership', values: ['Squad Lead', 'Platoon Lead'] },
    { name: 'Additional', values: ['Zeus', 'Mission Maker'] }
];

window.SOB_DEMO.specializationTracks = [
    { name: 'Commando', code: 'RC', ftx: 'Commando FTX', exam: 'Commando Exam' },
    { name: 'ARC', code: 'ARC', ftx: 'ARC FTX', exam: 'ARC Exam' },
    { name: 'Jumptrooper', code: 'JT', ftx: 'Jumptrooper FTX', exam: 'Jumptrooper Exam' }
];

window.SOB_DEMO.applications = [];
window.SOB_DEMO.recruitmentDays = ['Friday', 'Saturday', 'Sunday'];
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
 billets: ['Unbilleted', ...new Set(window.SOB_DEMO.elements.flatMap(e => e.slots.flatMap(slot => slot.billets)))],
 specializations:['Trooper','ARC','RC','JT'],
 training: window.SOB_DEMO.trainingGroups.flatMap(group => group.values),
 exams: window.SOB_DEMO.specializationTracks.map(track => track.exam),
 ftx: window.SOB_DEMO.specializationTracks.map(track => track.ftx),
 awards:window.SOB_DEMO.awardGroups.flatMap(g=>g.values)
};
// Fictional records placed in the official organizational structure.
window.SOB_DEMO.shops = [
    ['S-1', 'Admin', 'Administration'],
    ['S-2', 'Missions', 'Mission coordination'],
    ['S-3', 'Training', 'Training and qualifications'],
    ['S-4', 'Development', 'Development'],
    ['S-5', 'PR', 'Public relations']
];

const demoAssignments = [
    ['Brigade HQ', 'Brigade Commander', 'RC', ['S-1 · Admin']],
    ['Arca Company / Alpha Platoon', 'Platoon CO', 'Trooper', ['S-2 · Missions']],
    ['Arca Company / Zulu Platoon', 'Platoon XO', 'Trooper', []],
    ['Grey Company / Sierra Platoon / Squad 1', 'Squad Lead', 'Trooper', ['S-4 · Development']],
    ['Grey Company / Bravo Platoon / Squad 1', 'Squad Lead', 'ARC', []],
    ['Kilo Company / Echo Platoon / Squad 1', 'Squad Lead', 'ARC', ['S-3 · Training']],
    ['Kilo Company / Charlie Platoon / Squad 1', 'Squad Lead', 'JT', []],
    ['Arca Company / Alpha Platoon / Squad 1', '2IC', 'Trooper', []],
    ['Arca Company / Zulu Platoon / Squad 1', 'Trooper', 'Trooper', []],
    ['Grey Company / Warden', 'Trooper', 'Trooper', []],
    ['Grey Company / Sierra Platoon / Squad 1', 'Trooper', 'Trooper', []],
    ['Grey Company / Bravo Platoon / Squad 1', 'Trooper', 'Trooper', []],
    ['Kilo Company / Echo Platoon / Squad 1', 'Trooper', 'ARC', []],
    ['Kilo Company / Warden', 'Trooper', 'Trooper', []],
    ['Arca Company / Alpha Platoon / Squad 1', 'Trooper', 'Trooper', []],
    ['Grey Company / Sierra Platoon / Squad 1', 'Trooper', 'Trooper', []]
];

window.SOB_DEMO.members.forEach((member, i) => {
    const [unit, billet, specialization, shops] = demoAssignments[i];
    Object.assign(member, { unit, billet, specialization, shops });
    member.training = i === 0
        ? ['Basic Training 1', 'Basic Training 2', 'Medical', 'RTO', 'Commando']
        : i % 3 === 0 ? ['Basic Training 1', 'Medical'] : ['Basic Training 1'];
    member.exams = i === 0 ? ['Commando Exam'] : [];
    member.ftx = i === 0 ? ['Commando FTX'] : [];
    member.commandoNumber = i === 0 ? '0042' : '';
    delete member.shop;
});

// Fictional operation records; not live Discord or Arma data.
window.SOB_DEMO.attendance = window.SOB_DEMO.operations.flatMap((op, j) =>
    window.SOB_DEMO.members.map((m, i) => ({
        operation: op.id,
        member: m.id,
        signup: i % 5 === j ? 'Tentative' : i % 7 === j ? 'Not signed up' : 'Accepted',
        result: i % 6 === j ? 'Absent' : i % 7 === j ? 'Excused' : 'Present'
    }))
);

window.SOB_DEMO.scores = window.SOB_DEMO.operations.flatMap((op, j) =>
    window.SOB_DEMO.members.filter((m, i) => i % 6 !== j).map((m, i) => ({
        operation: op.id,
        member: m.id,
        enemies: (i * 7 + j * 3) % 22 + 3,
        vehicles: (i + j) % 5,
        revives: m.training.includes('Medical') ? 5 + j : (i + j) % 3
    }))
);
