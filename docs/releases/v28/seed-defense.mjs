import fs from 'node:fs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
const mode=process.argv[2]??'plan', ns=process.env.DEFENSE_NAMESPACE??'v28-defense-202612';
assert.ok(['plan','seed','pilot'].includes(mode)); assert.match(ns,/^[a-z][a-z0-9-]{3,31}$/);
const suffix=' ['+ns+']';
const dates=['2026-07-01','2026-07-31','2026-08-01','2026-08-31','2026-09-01','2026-09-30','2026-10-01','2026-10-31','2026-11-01','2026-11-30','2026-12-01','2026-12-19','2026-12-23'];
const statuses=['ACTIVE','ACTIVE','DRAFT','PENDING_APPROVAL','REJECTED','CLOSED','EXPIRED'];
const english='The fictional product team develops Java backend services. Work with an engineering mentor to build a small Spring Boot REST endpoint, check PostgreSQL queries, write tests and document changes in Git. Coursework experience is welcome.';
const vietnamese='Nhóm phần mềm giả lập cần sinh viên thực tập để phát triển cổng theo dõi vận hành. Bạn sẽ phân tích yêu cầu, triển khai chức năng nhỏ, kiểm thử và trao đổi với người hướng dẫn. Dự án sử dụng Java, Spring Boot, PostgreSQL và Git.';
const plans=dates.flatMap((date,i)=>[0,1].map(n=>({key:'job-'+(2*i+n+1),owner:i%2,created:date+(i===12?'T05:30:00':n?'T10:00:00':'T00:00:00'),english:n===0,status:i<2?'ACTIVE':statuses[(2*i+n)%statuses.length]})));
if(mode==='plan'){console.log(JSON.stringify({namespace:ns,plans},null,2));process.exit(0);}
const url=new URL(process.env.DEFENSE_BASE_URL??'');
assert.equal(url.protocol,'https:'); assert.equal(url.pathname,'/'); assert.equal(url.username,''); assert.equal(url.password,'');
assert.equal(process.env.DEFENSE_OPERATOR_APPROVAL,url.host+'/'+ns);
assert.ok(process.env.DEFENSE_ADMIN_EMAIL&&process.env.DEFENSE_ADMIN_PASSWORD);
const domain=process.env.DEFENSE_EMAIL_DOMAIN??'defense-rehearsal.invalid';
assert.match(domain,/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/);
const f=process.env.DEFENSE_JOURNAL; assert.ok(f&&f.endsWith('.json'));
const meta={origin:url.origin,namespace:ns,domain};
const lock=fs.openSync(f+'.lock','wx',0o600);
let s;
function persist(){
  const temp=fs.openSync(f+'.tmp','wx',0o600);
  try{fs.writeFileSync(temp,JSON.stringify(s,null,2));fs.fsyncSync(temp);}finally{fs.closeSync(temp);}
  fs.renameSync(f+'.tmp',f);
}
async function req(method,route,token,body,status=200){
  const multi=body instanceof FormData;
  const response=await fetch(url.origin+'/api'+route,{method,redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body&&!multi?{'Content-Type':'application/json'}:{})},
    body:body?(multi?body:JSON.stringify(body)):undefined});
  const payload=await response.json();
  if(response.status!==status||(status===200&&!payload.success))throw Error(method+' '+route+' HTTP '+response.status+' '+(payload.errorCode??''));
  return status===200?payload.data:payload;
}
async function once(key,fn){
  if(Object.hasOwn(s.done,key))return s.done[key];
  assert.equal(s.inFlight,null);
  s.inFlight=key;persist();
  s.done[key]=await fn();s.inFlight=null;persist();
  return s.done[key];
}
const get=(route,token)=>req('GET',route,token);
const login=(body)=>req('POST','/auth/login',null,body);
const post=(key,route,t,body)=>once(key,async()=>pick(await req('POST',route,t,body)));
const change=(key,route,t,body)=>once(key,async()=>pick(await req('PATCH',route,t,body)));
const pick=(x)=>x?{id:x.id,status:x.status,moderation:x.moderation}:true;
async function account(slug,role,name){
  if(!s.accounts[slug]){
    s.accounts[slug]={email:ns+'-'+slug+'@'+domain,password:randomBytes(18).toString('base64url')+'!Aa9'};
    persist();
  }
  const a=s.accounts[slug];
  await once('register:'+slug,async()=>{
    await req('POST','/auth/register',null,{email:a.email,password:a.password,role,fullName:name+suffix,...(role==='COMPANY'?{companyName:name+suffix}:{})});return true;
  });
  const auth=await login({email:a.email,password:a.password}); assert.equal(auth.user.role,role);
  const own=await get(role==='COMPANY'?'/companies/me':'/students/me',auth.token);
  assert.ok(Number.isSafeInteger(own.id));
  if(a.id)assert.equal(own.id,a.id);
  a.id=own.id;a.userId=auth.user.id;persist();
  return {id:own.id,token:auth.token};
}
function details(row,manual=false){
  return {title:(row.english?'Backend API engineering':'Thực tập phát triển công cụ nội bộ')+suffix+' '+row.key,
    description:row.english?english:vietnamese,requirements:row.english?'Java, Spring Boot, PostgreSQL, Git and unit testing.':'Có kiến thức Java, Spring Boot, PostgreSQL, Git và kiểm thử.',
    location:row.owner===0?'Hà Nội':'Đà Nẵng',jobType:'INTERNSHIP',workingModel:'HYBRID',
    status:'DRAFT',deadline:row.status==='EXPIRED'?row.created.slice(0,10):'2027-01-31',skills:[{skillName:manual?'Quy trình mô phỏng '+ns:'Java',importance:'REQUIRED',minLevel:'BEGINNER'}]};
}
try{
  s=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{...meta,accounts:{},done:{},history:{},inFlight:null};
  for(const [key,val] of Object.entries(meta))assert.equal(s[key],val);
  assert.equal(s.inFlight,null,'Unresolved write. Reconcile the named operation from AWS before resuming.');
  const a=await login({email:process.env.DEFENSE_ADMIN_EMAIL,password:process.env.DEFENSE_ADMIN_PASSWORD});
  assert.equal(a.user.role,'ADMIN');const admin=a.token;
  const dashboard=await get('/admin/dashboard',admin); assert.equal(dashboard.timeZone,'Asia/Ho_Chi_Minh');
  const now=Date.parse(dashboard.asOf); assert.ok(Number.isFinite(now));
  const companies=[];
  for(const [i,name] of ['Phòng lab Vận Đơn','Xưởng phần mềm Mô Hình','Nhóm công nghệ Bản Đồ'].entries()){
    const company=await account('company-'+(i+1),'COMPANY',name); companies.push(company);
    if(i<2)await change('verify:'+i,'/admin/companies/'+company.id+'/status',admin,{status:'VERIFIED'});
  }
  const owner=companies[0].token;
  if(mode==='pilot'){
    assert.equal(String(companies[0].id),process.env.DEFENSE_PILOT_COMPANY_ID);
    const draft=await post('pilot:draft','/jobs',owner,details({key:'pilot-first-submit',owner:0,english:true}));
    const active=await change('pilot:submit','/jobs/'+draft.id+'/status',owner,{status:'PENDING_APPROVAL',expectedModerationEventId:draft.moderation.eventId});
    assert.equal(active.status,'ACTIVE');assert.equal(active.moderation.reason,'AUTO_APPROVED_V1');
    const inbox=await get('/notifications?size=100',owner);
    assert.equal(inbox.items.filter(x=>x.type==='JOB_STATUS_CHANGED'&&x.referenceId===draft.id).length,1);
    console.log(JSON.stringify({pilotJobId:draft.id,oneNotification:true}));
  }else{
    const actors=[], cvs=[];
    const cv=fs.readFileSync(process.env.DEFENSE_ENGLISH_CV);
    assert.ok(cv.length<=10485760&&cv.subarray(0,5).toString()==='%PDF-');
    for(const [i,name] of ['Hà Minh An','Lê Phương Nguyên','Đặng Quỳnh Chi'].entries()){
      const actor=await account('student-'+(i+1),'STUDENT',name);actors.push(actor);
      const form=new FormData();form.append('file',new Blob([cv],{type:'application/pdf'}),'synthetic-'+(i+1)+'-'+ns+'.pdf');
      const uploaded=await post('cv:'+i,'/students/me/cv?active=true',actor.token,form);
      const parsed=await post('parse:'+i,'/students/me/cv/'+uploaded.id+'/reanalyze',actor.token,{});
      assert.equal(parsed.status,'READY');
      assert.equal((await get('/students/me/cv/'+uploaded.id+'/analysis',actor.token)).processingVersion,'english-spacy-v2-skills-v1');
      cvs.push(uploaded.id);
    }
    async function job(row,custom=false){
      const company=companies[row.owner];
      const draft=await post(row.key+':draft','/jobs',company.token,details(row,custom));
      let current=draft;const status='/jobs/'+draft.id+'/status';
      if(row.status!=='DRAFT'){
        current=await change(row.key+':submit',status,company.token,{status:'PENDING_APPROVAL'});
        if(row.status!=='PENDING_APPROVAL'){
          current=await change(row.key+':review',status,admin,{status:row.status==='REJECTED'?'REJECTED':'ACTIVE',expectedModerationEventId:current.moderation.eventId});
          if(['EXPIRED','CLOSED'].includes(row.status))current=await change(row.key+':finish',status,row.status==='EXPIRED'?admin:company.token,{status:row.status});
        }
      }
      assert.equal(current.status,row.status);
      return {...row,id:draft.id,companyId:company.id,title:details(row,custom).title};
    }
    for(const row of plans){
      if(Date.parse(row.created+'+07:00')+3600000>now)continue;
      s.history[row.key]=await job(row);persist();
    }
    await job({key:'unverified',owner:2,english:false,status:'DRAFT'});
    const held=await job({key:'new-skill',owner:0,english:false,status:'PENDING_APPROVAL'},true);
    const hold=await get('/jobs/'+held.id,admin);
    assert.ok(hold.skills.some(x=>x.aiSupported===false));
    assert.equal((await req('PATCH','/jobs/'+held.id+'/status',admin,{status:'ACTIVE',expectedModerationEventId:hold.moderation.eventId},409)).errorCode,'JOB_SKILL_VOCABULARY_PENDING');
    await req('GET','/public/jobs/'+held.id,null,null,404);
    const en=s.history['job-1'].id,vi=s.history['job-2'].id, apps=[];
    for(const [i,actor] of actors.entries()){
      for(const id of [en,vi])apps.push(await post('apply:'+i+':'+id,'/jobs/'+id+'/apply',actor.token,
        {cvFileId:cvs[i],coverLetter:'Ứng viên giả lập trình diễn dự án Java, Git và kiểm thử.'}));
    }
    for(const [i,status,t] of [[0,'REVIEWED',owner],[2,'ACCEPTED',owner],[4,'REJECTED',owner],[5,'WITHDRAWN',actors[2].token]])
      await change('application-status:'+i,'/applications/'+apps[i].id+'/status',t,{status});
    const student=actors[0].token, app=apps[0].id;
    await post('saved:job','/students/me/saved-jobs/'+en,student);
    await post('saved:search','/students/me/saved-searches',student,{name:'Java'+suffix,keyword:'Backend',jobType:'INTERNSHIP',workingModel:'HYBRID'});
    await post('saved:candidate','/companies/me/saved-candidates',owner,{applicationId:app,note:'Hồ sơ tổng hợp.'});
    const conv=await post('conversation','/conversations',owner,{applicationId:app});
    await post('message:company','/conversations/'+conv.id+'/messages',owner,{content:'Bạn có thể trình bày cách kiểm thử phân trang?'});
    await post('message:student','/conversations/'+conv.id+'/messages',student,{content:'Em kiểm tra biên ngày, thứ tự và trang trống.'});
    const scheduledAt='2026-12-23T10:00:00';
    if(now<Date.parse(scheduledAt+'+07:00')){
      const interview=await post('interview','/companies/me/interviews',owner,{applicationId:app,title:'Trao đổi dự án'+suffix,
        scheduledAt,durationMinutes:40,meetingType:'ONSITE',locationOrLink:'Phòng mô phỏng 2'});
      await change('interview:confirm','/students/me/interviews/'+interview.id+'/respond',student,{expectedStatus:'SCHEDULED',status:'CONFIRMED'});
    }
    await post('invitation','/companies/me/invitations',owner,{studentId:actors[0].id,jobId:vi,message:'Mời trao đổi thêm về dự án Java giả lập.'});
    const recommendation=await once('recommendation',async()=>{
      const run=await req('POST','/students/me/recommendations/generate',student,{cvId:cvs[0],threshold:0,limit:100});
      assert.equal(run.algorithmVersion,'english-global-idf-recommendation-v2');
      assert.equal(run.status,'SUCCESS');
      return {id:run.id,rows:run.results.length,primary:run.results.some(x=>x.jobId===en&&x.rankingTier==='PRIMARY'),fallback:run.results.some(x=>x.jobId===vi&&x.rankingTier==='FALLBACK')};
    });
    assert.ok(recommendation.primary&&recommendation.fallback, 'The global result limit or live corpus kept a demo job out. Do not regenerate blindly or change production ranking. Inspect the persisted run.');
    for(const [id,tier] of [[en,'PRIMARY'],[vi,'FALLBACK']]){
      await once('ranking:'+tier,async()=>{
        const root='/companies/me/jobs/'+id+'/candidate-ranking-runs';
        const run=await req('POST',root,owner,{threshold:0,primaryLimit:5,fallbackLimit:5});
        assert.equal(run.algorithmVersion,'english-global-idf-candidate-ranking-v2');
        const detail=await get(root+'/'+run.id,owner);
        assert.ok(detail.results.some(x=>x.rankingTier===tier));
        return {id:run.id,rows:detail.results.length};
      });
    }
    assert.ok((await get('/notifications?size=100',student)).items.length>0);
    const safe={namespace:ns,asOf:dashboard.asOf,jobs:Object.values(s.history),unsupportedJobId:held.id,approvedJobs:[en,vi],
      applications:apps.map(x=>x.id),cvIds:cvs,recommendationRunId:recommendation.id,conversationId:conv.id,
      pilotCompanyId:companies[0].id,rankings:[s.done['ranking:PRIMARY'],s.done['ranking:FALLBACK']]};
    fs.writeFileSync(f+'.public.json',JSON.stringify(safe,null,2)+'\n',{mode:0o600});
    console.log(JSON.stringify({namespace:ns,jobs:safe.jobs.length,pendingSkill:held.id,recommendationRunId:recommendation.id}));
  }
}finally{fs.closeSync(lock);fs.unlinkSync(f+'.lock');}
