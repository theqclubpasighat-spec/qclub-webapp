import { signApplicantFiles, canonicalApplications, applicantPath, PRIVATE_BUCKET } from './storage.js';
// Server transport for the legacy website. This does not enable the cutover:
// cloud.js must switch only after public submissions and checkout are migrated.
import {authenticate,SecurityError} from './foundation.js';
const publicValue=v=>v===null||['string','number','boolean'].includes(typeof v)||(Array.isArray(v)&&v.every(x=>x===null||['string','number','boolean'].includes(typeof x)));
const fields=(value,names)=>Object.fromEntries(names.filter(k=>Object.hasOwn(value||{},k)&&publicValue(value[k])).map(k=>[k,value[k]]));
const rows=(value,names)=>(Array.isArray(value)?value:[]).map(v=>fields(v,names));
const CLUB=['name','upiId','upiName','tagline','tagline2','location','musicUrl','videoUrl','heroSpeed','hoursNote','isOpenNow','aboutTitle','heroSlides','termsTitle','footerAbout','refundTitle','tickerSpeed','aboutContent','homeFeatures','privacyTitle','termsContent','contactTitle','liveStreamUrl','refundContent','shopPageTitle','contactContent','membershipNote','privacyContent','tvCustomSlides','tvShowcaseMode','handicapTitle','handicapContent','bookPageTitle','bookPageSubtitle','footerAboutLabel','footerTermsLabel','heroBookBtnLabel','heroShopBtnLabel','shopPageSubtitle','showInstallSteps','foosballInfoTitle','footerDescription','footerRefundLabel','airHockeyInfoTitle','footerContactLabel','footerPrivacyLabel','balancedFormatTitle','foosballInfoContent','membershipPageTitle','airHockeyInfoContent','massageChairInfoTitle','balancedFormatSubtitle','heroMembershipBtnLabel','membershipPageSubtitle','massageChairInfoContent','balancedFormatDescription','tournamentDisclaimerTitle','tournamentDisclaimerContent'];
const PLAYER=['id','name','city','location','photo','videoUrl','games','group','achievements','bestBreak','bio','style','yearsPlaying','snookerWins','snookerLosses','poolWins','poolLosses'];
const MATCH=['id','bestOf','break1','break2','handicap1','handicap2','matchNo','p1','p2','p1Group','p2Group','result','round','score1','score2','status','winner','updatedAt'];
const TABLE=['id','label','memberPricePerHour','pricePerHour'];
const ITEM=['id','name','displayName','description','price','image','imagePath','inStock','onlineOrderEnabled','available','category'];
const PRIVATE={
 ADMIN:['jobApplications','memberRegistry','foodOrders','archivedFoodOrders','shopReceipts','paymentOrders','inventoryItems','speakerAlerts','whatsappJobs','reviewHistory','matchLedger','qChaseActiveGames'],
 STAFF:['memberRegistry','foodOrders','archivedFoodOrders','shopReceipts','inventoryItems','speakerAlerts','whatsappJobs','matchLedger','qChaseActiveGames'],
 COMMITTEE:['reviewHistory'],
};
const WRITABLE={
 ADMIN:['club','offers','photos','booking','players','foodPage','hallOfFame','jobSettings','membersPage','memberships','menuCatalog','shopCatalog','tournaments','mediaLibrary','tvIntroVideos','hiddenTvVideoUrls','tvChannelMode','jobApplications','memberRegistry','foodOrders','archivedFoodOrders','shopReceipts','inventoryItems','speakerAlerts','whatsappJobs','reviewHistory','matchLedger','qChaseActiveGames'],
 STAFF:['booking','foodOrders','archivedFoodOrders','shopReceipts','inventoryItems','speakerAlerts','whatsappJobs','matchLedger','qChaseActiveGames','tvIntroVideos','hiddenTvVideoUrls','tvChannelMode'],
 COMMITTEE:['players','reviewHistory'],
};
export function websitePublicState(state={}){
 const club=fields(state.club,CLUB);
 club.contact=fields(state.club?.contact,['email1','email2','phone1','phone2']);
 const menuCatalog=Object.fromEntries(Object.entries(state.menuCatalog||{}).map(([id,category])=>[id,{...fields(category,['title','image','imagePath']),items:rows(category?.items,ITEM)}]));
 const shopCatalog={...fields(state.shopCatalog,['badge1','badge2','heading','topLabel','description','updatedAt']),items:(state.shopCatalog?.items||[]).map(item=>({...fields(item,['id','name','desc','price','amazonUrl','badge','img','imagePath','images','stock','optionGroupLabel']),options:rows(item.options,['id','img','label','stock'])}))};
 return {club,menuCatalog,shopCatalog,
 offers:rows(state.offers,['id','details','price','title']),
 photos:rows(state.photos,['id','caption','createdAt','url','dataUrl','storagePath']),
 foodPage:fields(state.foodPage,['title','subtitle']),
 players:rows(state.players,PLAYER),
 hallOfFame:rows(state.hallOfFame,['id','name','title','photo','year','achievement','description']),
 membersPage:rows(state.membersPage,['id','name','tier','joinedOn','note','photo','photoPath','createdAt','updatedAt']),
 memberships:rows(state.memberships,['id','tier','price','perks','note']),
 jobSettings:{acceptingApplications:state.jobSettings?.acceptingApplications===true,currentCycle:String(state.jobSettings?.currentCycle||''),positions:(state.jobSettings?.positions||[]).map(p=>typeof p==='string'?p:fields(p,['id','title','description']))},
 announcements:rows(state.announcements,['id','text','link','createdAt','expiresAt','type']),
 tvIntroVideos:rows(state.tvIntroVideos,['id','name','videoUrl','videoPath','createdAt']),
 hiddenTvVideoUrls:(Array.isArray(state.hiddenTvVideoUrls)?state.hiddenTvVideoUrls:[]).filter(u=>typeof u==='string'),
 tvChannelMode:['auto','draw','scores','videos'].includes(String(state.tvChannelMode||'auto'))?String(state.tvChannelMode):'auto',
 booking:{tables:rows(state.booking?.tables,TABLE)},
 tournaments:(state.tournaments||[]).map(t=>({...fields(t,['id','name','month','game','format','isCurrent','participantIds','registrationFee','registrationNote','balancedFormatTitle','balancedFormatSubtitle','balancedFormatDescription','createdAt','updatedAt']),matches:rows(t.matches,MATCH)})),
 };
}
export function websiteActorState(state,role){
 if(!Object.hasOwn(PRIVATE,role))throw new SecurityError(403,'FORBIDDEN');
 const view=websitePublicState(state);
 for(const key of PRIVATE[role])view[key]=structuredClone(state[key]||[]);
 if(role==='ADMIN'||role==='STAFF')view.booking=structuredClone(state.booking||{});
 if(role==='ADMIN')view.players=structuredClone(state.players||[]);
 if(role==='COMMITTEE')view.players=rows(state.players,[...PLAYER,'committeeNotes','lastReviewDate','reviewRecommendation','reviewStatus']);
 return view;
}
export function applyWebsitePatch(state,role,patch){
 if(!Object.hasOwn(WRITABLE,role))throw new SecurityError(403,'FORBIDDEN');
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length)throw new SecurityError(400,'INVALID_PATCH');
 if(Object.keys(patch).some(k=>!WRITABLE[role].includes(k)))throw new SecurityError(403,'FORBIDDEN');
 if(JSON.stringify(patch).length>1_000_000)throw new SecurityError(413,'PATCH_TOO_LARGE');
 for(const [key,value] of Object.entries(patch)){
  const objects=['club','booking','foodPage','jobSettings','menuCatalog','shopCatalog'];
  if(objects.includes(key)?(!value||typeof value!=='object'||Array.isArray(value)):!Array.isArray(value))throw new SecurityError(400,'INVALID_PATCH');
 }
 const uniqueRows=value=>Array.isArray(value)&&value.every(v=>v&&typeof v==='object'&&typeof v.id==='string')&&new Set(value.map(v=>v.id)).size===value.length;
 // Preserve every server-owned section, including credentials and gateway records.
 const next=structuredClone(state);
 for(const [key,value] of Object.entries(patch))next[key]=key==='jobApplications'?canonicalApplications(value):structuredClone(value);
 // Restricted roles cannot change catalogue prices through operational payloads.
 if(role==='STAFF'&&patch.booking){
  if(JSON.stringify(patch.booking.tables)!==JSON.stringify(state.booking?.tables))throw new SecurityError(403,'FORBIDDEN');
  next.booking={...state.booking,...fields(patch.booking,['lastSeenRequestAt']),requests:structuredClone(patch.booking.requests||[]),blockedSlots:structuredClone(patch.booking.blockedSlots||[])};
 }
 // Restricted roles cannot erase private fields by posting a public projection.
 if(role==='COMMITTEE'&&patch.players){
  const current=new Map((state.players||[]).map(p=>[p.id,p]));
  if(!uniqueRows(patch.players))throw new SecurityError(400,'INVALID_PATCH');
  next.players=patch.players.map(p=>{if(!current.has(p.id))throw new SecurityError(403,'FORBIDDEN');return {...current.get(p.id),...fields(p,['group','committeeNotes','lastReviewDate','reviewRecommendation','reviewStatus'])};});
  if(next.players.length!==current.size)throw new SecurityError(403,'FORBIDDEN');
 }
 return next;
}
export async function websiteStateTransport(db,req){
 const method=String(req.method||'GET').toUpperCase();
 if(!['GET','PATCH','POST'].includes(method))throw new SecurityError(405,'METHOD_NOT_ALLOWED');
 if(req.headers?.['sec-fetch-site']==='cross-site')throw new SecurityError(403,'CROSS_SITE_REQUEST');
 const actor=req.headers?.authorization?await authenticate(db,req):null;
 if(method==='PATCH'&&!actor)throw new SecurityError(401,'AUTH_REQUIRED');
 if(method==='POST'){
  const kind=String(req.body?.kind||''); const payload=req.body?.payload;
  if(!['booking','job_application'].includes(kind)||!payload||typeof payload!=='object'||Array.isArray(payload))throw new SecurityError(400,'INVALID_SUBMISSION');
  if(JSON.stringify(payload).length>200000)throw new SecurityError(413,'SUBMISSION_TOO_LARGE');
  if(kind==='job_application') {
   for(const key of ['photo','aadhaarFile','panFile']) if(!applicantPath(payload[key])||payload[key]?.bucket!==PRIVATE_BUCKET) throw new SecurityError(400,'PRIVATE_DOCUMENT_REQUIRED');
   Object.assign(payload,canonicalApplications([payload])[0]);
  }
  const saved=await db.from('qclub_public_submissions').insert({kind,payload}).select('id,created_at').single();
  if(saved.error||!saved.data)throw new SecurityError(503,'SUBMISSION_UNAVAILABLE');
  if(kind==='job_application'){
    try{
      const mode=String(process.env.MSG91_WHATSAPP_MODE||'dry_run').trim().toLowerCase();
      const authKey=String(process.env.MSG91_AUTH_KEY||'').trim();
      const sender=String(process.env.MSG91_SENDER_NUMBER||'').trim();
      const template=String(process.env.MSG91_JOB_APPLICATION_RECEIVED_TEMPLATE||'job_application_received').trim();
      const digits=String(payload.phone||'').replace(/\D/g,'');
      const phone=digits.length===11&&digits.startsWith('0')?'91'+digits.slice(1):digits.length===10?'91'+digits:digits;
      if(mode==='live'&&authKey&&sender&&phone&&template){
        const waBody={
          integrated_number:sender,
          content_type:'template',
          payload:{
            to:phone,
            messaging_product:'whatsapp',
            type:'template',
            template:{
              name:template,
              language:{code:'en',policy:'deterministic'},
              components:[{type:'body',parameters:[{type:'text',text:String(payload.name||'Applicant').slice(0,120)},{type:'text',text:String(payload.applicationId||saved.data.id).slice(0,120)}]}],
            },
          },
        };
        for(let i=0;i<2;i++){
          const r=await fetch('https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/',{method:'POST',headers:{'Content-Type':'application/json',authkey:authKey},body:JSON.stringify(waBody)});
          if(r.ok||r.status<500)break;
          if(i===0)await new Promise(x=>setTimeout(x,300));
        }
      }
    }catch{}
  }
  return {ok:true,id:saved.data.id,createdAt:saved.data.created_at};
 }
 const {data,error}=await db.from('qclub_state').select('state,updated_at').eq('key','main').single();
 if(error||!data)throw new SecurityError(503,'STATE_UNAVAILABLE');
 if(method==='GET')return {state:actor?await signApplicantFiles(db,websiteActorState(data.state,actor.role)):websitePublicState(data.state),updatedAt:data.updated_at,role:actor?.role||null};
 // Preserve PostgreSQL precision. Do not round both revisions through Date.
 if(req.body?.baseUpdatedAt!==data.updated_at)throw new SecurityError(409,'STATE_CONFLICT');
 const next=applyWebsitePatch(data.state,actor.role,req.body?.patch);
 // Polling clients sometimes resubmit a patch equal to the saved state.
 // This is not a website edit and must not invalidate a CMS draft.
 if(JSON.stringify(next)===JSON.stringify(data.state))
  return {ok:true,updatedAt:data.updated_at,state:await signApplicantFiles(db,websiteActorState(data.state,actor.role))};
 const updatedAt=new Date(Math.max(Date.now(),Date.parse(data.updated_at)+1)).toISOString();
 const saved=await db.from('qclub_state').update({state:next,updated_at:updatedAt}).eq('key','main').eq('updated_at',data.updated_at).select('updated_at').maybeSingle();
 if(saved.error)throw new SecurityError(503,'STATE_UNAVAILABLE');
 if(!saved.data)throw new SecurityError(409,'STATE_CONFLICT');
 return {ok:true,updatedAt:saved.data.updated_at,state:await signApplicantFiles(db,websiteActorState(next,actor.role))};
}
