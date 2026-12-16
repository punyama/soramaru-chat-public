export const minute=60_000,hour=60*minute,day=24*hour
export const domains=['language','nature','numbers','english','care','organize'] as const
export type Domain=typeof domains[number]
export const labels:Record<Domain,string>={language:'言葉',nature:'動物・自然',numbers:'算数',english:'英語',care:'思いやり',organize:'段取り'}

export const relations={
  family:{name:'家族',limit:4,rate:25},partner:{name:'恋人',limit:1,rate:20},
  best:{name:'親友',limit:5,rate:20},friend:{name:'フレンド',limit:10,rate:10}
} as const
export type Relation=keyof typeof relations

export const abilities={care:'やさしさ',language:'おしゃべり',nature:'ものしり',numbers:'ひらめき',organize:'おてつだい'} as const
export type Ability=keyof typeof abilities
export const abilityKeys=Object.keys(abilities) as Ability[]
export const ability=(d:Domain)=>d==='english'?'language':d
export const jstDay=(at:number)=>Math.floor((at+9*hour)/day)
export const pointsFor=(scores:Scores,d:Ability)=>Math.min(rules.growth.maxDomainXP,scores[d]+(d==='language'?scores.english:0))
export const stars=(xp:number)=>Math.min(5,Math.floor(xp/rules.growth.starStep)+1)

// ルールを変更するときは版も変える。すでに確定したイベントは再計算しない。
export const rules={
  rulesVersion:'growth-v2',historyDays:90,
  bond:{initial:60,minimum:0,maximum:100,absenceGraceHours:72,decayIntervalHours:24,decayPerInterval:1,maxLossPerAbsence:5,
    absenceFloor:20,eligibleInteractionGain:2,maxGainPerDay:6,lonelyAfterHours:72,tearAfterHours:168,tearMaxSeconds:2},
  learning:{offlineBudgetHours:24,defaultActivity:'observe_room',observationIntervalMinutes:360,observationNatureXP:1,lessonDurationMinutes:120,maxQueuedBooks:3,
    firstCompletionPrimaryXP:6,firstCompletionSecondaryXP:2,reviewPrimaryXP:2,maxReviewRewardsPerBookPerDay:3},
  growth:{domains,starStep:200,requiredLessons:3,maxDomainXP:1000,maxDomainLevel:10,levelFactor:10,chatPrimaryXP:2,maxRewardedChatTurnsPerRolling24Hours:6,
    practiceXP:5,maxRewardedPracticesPerAbilityPerDay:2,maxJobMastery:100,masteryPerPractice:1,maxMasteryGainPerRolling24Hours:2},
  concerns:{maxOpenEvents:3,slotHours:4,answerXP:2,answerBond:1},
  notifications:{defaultEnabled:false,zone:'Asia/Tokyo',localWindowStart:'08:00',localWindowEnd:'22:00',
    minimumWindowMinutes:30,maxPushPerRolling24Hours:1,maxPushPerRolling7Days:3,maxPushTTLMinutes:30,pauseAfterDays:7},
  social:{maxMessageLength:1000,page:50,maxPostsPerMinute:15,maxGroups:5,maxMembers:50,affinityGain:2,affinityMax:100,visitDurationHours:24,maxActiveVisitsPerCompanion:1,inviteExpiresHours:168,shareCardDefaultExpiresHours:24,
    shareCardHours:[1,6,24,72,168],maxCardLength:400,maxLetterLength:1200},
  economy:{
    version:'points-v1',campaign:'welcome-v1',initial:{demo:9999999,standard:5000},
    daily:100,milestones:[{days:7,points:200,ticket:'SR'},{days:30,points:1000,ticket:'SSR'}],
    question:15,ad:20,maxAds:5,adDuration:8,adExpires:180,letterMax:1000,letterDaily:3000,
    purchase:{price:1000,base:1000,tiers:[[90,115],[70,110],[40,105],[0,100]],quoteMinutes:10},
    monthly:{price:500,points:1000,days:30},groupRate:5,
    pool:'sky-1',single:100,ten:1000,guaranteed:50,rates:{N:60,R:25,SR:12,SSR:3},special:{SR:80,SSR:20}
  },
  commerce:{mode:'off',transferable:false,resaleEnabled:false,cashoutEnabled:false},
  maxAnswerLength:400,outfits:5
} as const
export const level=(xp:number)=>Math.min(rules.growth.maxDomainLevel,Math.floor(Math.sqrt(xp/rules.growth.levelFactor)))
export const threshold=(lv:number)=>rules.growth.levelFactor*lv*lv
export const totals=()=>({language:0,nature:0,numbers:0,english:0,care:0,organize:0})
export type Scores=ReturnType<typeof totals>
