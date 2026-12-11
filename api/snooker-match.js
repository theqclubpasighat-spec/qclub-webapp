import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
function reply(res,status,body){res.setHeader("Cache-Control","no-store, max-age=0");return res.status(status).json(body);}
function client(){const url=process.env.SUPABASE_URL||process.env.VITE_SUPABASE_URL;const key=process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.QCLUB_SUPABASE_SERVICE_ROLE_KEY;if(!url||!key)throw Error("Backend credentials missing");return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});}
async function staff(req,db){const h=String(req.headers?.authorization||"");const token=/^Bearer\s+/i.test(h)?h.replace(/^Bearer\s+/i,"").trim():"";if(!token)return null;const hash=createHash("sha256").update(token).digest("hex");const {data,error}=await db.from("snooker_auth_sessions").select("role,staff_id").eq("token_hash",hash).is("revoked_at",null).gt("expires_at",new Date().toISOString()).maybeSingle();return !error&&data&&["ADMIN","STAFF"].includes(data.role)?data:null;}
export default async function handler(req,res){
 try{
  const db=client();
  if(req.method==="GET"){
   const key=String(req.query?.table||"").toLowerCase();if(!["t1","t2"].includes(key))return reply(res,400,{ok:false,error:"INVALID_TABLE"});
   const {data,error}=await db.from("qclub_snooker_match_live").select("snapshot,revision,updated_at,updated_by").eq("table_key",key).maybeSingle();if(error)throw error;
   return reply(res,200,{ok:true,table_key:key,snapshot:data?.snapshot||null,revision:Number(data?.revision||0),updated_at:data?.updated_at||null,updated_by:data?.updated_by||null});
  }
  if(req.method==="POST"){
   const actor=await staff(req,db);if(!actor)return reply(res,401,{ok:false,error:"STAFF_OR_ADMIN_LOGIN_REQUIRED"});
   const b=req.body&&typeof req.body==="object"?req.body:{},key=String(b.table_key||"").toLowerCase(),rev=Number(b.expected_revision),snap=b.snapshot;
   if(!["t1","t2"].includes(key)||!Number.isInteger(rev)||rev<0||!snap||typeof snap!=="object"||Array.isArray(snap)||snap.tableKey!==key)return reply(res,400,{ok:false,error:"INVALID_REQUEST"});
   if(JSON.stringify(snap).length>180000)return reply(res,413,{ok:false,error:"SNAPSHOT_TOO_LARGE"});
   const {data,error}=await db.rpc("qclub_publish_snooker_match_live",{p_table_key:key,p_snapshot:snap,p_expected_revision:rev,p_updated_by:String(actor.staff_id||"staff").slice(0,100)});if(error)throw error;
   const row=Array.isArray(data)?data[0]:data;
   if(!row){const {data:latest}=await db.from("qclub_snooker_match_live").select("snapshot,revision,updated_at,updated_by").eq("table_key",key).maybeSingle();return reply(res,409,{ok:false,error:"SCORE_CHANGED_ON_ANOTHER_DEVICE",snapshot:latest?.snapshot||null,revision:Number(latest?.revision||0),updated_at:latest?.updated_at||null});}
   return reply(res,200,{ok:true,snapshot:row.snapshot,revision:Number(row.revision),updated_at:row.updated_at,updated_by:row.updated_by});
  }
  res.setHeader("Allow","GET, POST");return reply(res,405,{ok:false,error:"METHOD_NOT_ALLOWED"});
 }catch(error){console.error("snooker-match API error",{message:error?.message||"Unknown"});return reply(res,503,{ok:false,error:"SNOOKER_MATCH_UNAVAILABLE"});}
}
