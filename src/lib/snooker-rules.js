export const BALLS = [
  {key:"red",label:"Red",points:1,color:"#c62828",text:"#fff"},
  {key:"yellow",label:"Yellow",points:2,color:"#f3d33b",text:"#171717"},
  {key:"green",label:"Green",points:3,color:"#198754",text:"#fff"},
  {key:"brown",label:"Brown",points:4,color:"#80502d",text:"#fff"},
  {key:"blue",label:"Blue",points:5,color:"#246bd6",text:"#fff"},
  {key:"pink",label:"Pink",points:6,color:"#e98ab8",text:"#171717"},
  {key:"black",label:"Black",points:7,color:"#171717",text:"#fff"},
];
export const FINAL_ORDER=["yellow","green","brown","blue","pink","black"];
const colours=BALLS.filter(b=>b.key!=="red");
const clone=x=>JSON.parse(JSON.stringify(x));
const id=()=>"evt_"+Date.now().toString(36)+"_"+Math.random().toString(36).slice(2,7);
export function createFrame(startPlayer=0){return {startPlayer,currentPlayer:startPlayer,scores:[0,0],breaks:[0,0],highestBreak:[0,0],redsRemaining:15,phase:"RED",finalColourIndex:0,freeBallPending:false,status:"ACTIVE",winner:null,resultSaved:false,events:[],startedAt:new Date().toISOString()};}
export function createMatch({tableKey,tableName,playerNames,bestOf=5,startPlayer=0}){
 const names=(playerNames||[]).map(x=>String(x||"").trim().slice(0,40));
 if(!names[0]||!names[1]||names[0].toLowerCase()===names[1].toLowerCase())throw Error("Enter two different player names.");
 const bo=[1,3,5,7,9].includes(Number(bestOf))?Number(bestOf):5;
 return {id:"match_"+Date.now().toString(36),tableKey,tableName,playerNames:names,bestOf:bo,targetFrames:Math.floor(bo/2)+1,framesWon:[0,0],frameNo:1,frameResults:[],status:"ACTIVE",startedAt:new Date().toISOString(),endedAt:null,currentFrame:createFrame(startPlayer)};
}
function before(f){return {currentPlayer:f.currentPlayer,scores:[...f.scores],breaks:[...f.breaks],highestBreak:[...f.highestBreak],redsRemaining:f.redsRemaining,phase:f.phase,finalColourIndex:f.finalColourIndex,freeBallPending:f.freeBallPending,status:f.status,winner:f.winner};}
function action(f,label,detail,fn){const n=clone(f),b=before(f);fn(n);n.events=[...f.events,{id:id(),at:new Date().toISOString(),playerIndex:f.currentPlayer,label,detail:detail||"",before:b}];return n;}
function decide(f){if(f.scores[0]===f.scores[1])return {...f,status:"RESPOT_REQUIRED",phase:"RESPOT_BLACK",winner:null};return {...f,status:"COMPLETE",phase:"COMPLETE",winner:f.scores[0]>f.scores[1]?0:1};}
export function pot(f,key){
 if(f.status!=="ACTIVE")throw Error("Frame is not active.");
 const ball=BALLS.find(x=>x.key===key);if(!ball)throw Error("Unknown ball.");
 let pts=ball.points,label=ball.label+" potted",free=false;
 if(f.phase==="RED"){if(key==="red"){if(f.redsRemaining<1)throw Error("No reds remain.");pts=1;}else if(f.freeBallPending&&key!=="red"){pts=1;free=true;label="Free ball ("+ball.label+") potted as red";}else throw Error("A red is the ball on.");}
 else if(f.phase==="COLOUR"){if(!colours.some(x=>x.key===key))throw Error("A colour is the ball on.");}
 else if(f.phase==="FINAL_COLOURS"){if(key!==FINAL_ORDER[f.finalColourIndex])throw Error("Next ball is "+FINAL_ORDER[f.finalColourIndex]+".");}
 else if(f.phase==="RESPOT_BLACK"){if(key!=="black")throw Error("Only the respotted black is on.");pts=7;}
 else throw Error("Invalid scoring phase.");
 return action(f,label,"+"+pts,n=>{
  const p=n.currentPlayer;n.scores[p]+=pts;n.breaks[p]+=pts;n.highestBreak[p]=Math.max(n.highestBreak[p],n.breaks[p]);n.freeBallPending=false;
  if(f.phase==="RED"){if(!free)n.redsRemaining--;n.phase="COLOUR";}
  else if(f.phase==="COLOUR"){if(n.redsRemaining>0)n.phase="RED";else{n.phase="FINAL_COLOURS";n.finalColourIndex=0;}}
  else if(f.phase==="FINAL_COLOURS"){n.finalColourIndex++;if(n.finalColourIndex>=6)Object.assign(n,decide(n));}
  else if(f.phase==="RESPOT_BLACK"){Object.assign(n,decide(n));}
 });
}
export function miss(f){if(f.status!=="ACTIVE")throw Error("Frame is not active.");return action(f,"Miss / end visit","Turn passed",n=>{n.breaks[n.currentPlayer]=0;n.currentPlayer=1-n.currentPlayer;n.freeBallPending=false;});}
export function foul(f,penalty=4){if(f.status!=="ACTIVE")throw Error("Frame is not active.");const pts=(f.phase==="RESPOT_BLACK"||(f.phase==="FINAL_COLOURS"&&f.finalColourIndex===5))?7:Math.max(4,Math.min(7,Number(penalty)||4));return action(f,"Foul","Opponent +"+pts,n=>{const offender=n.currentPlayer,opp=1-offender;n.scores[opp]+=pts;n.breaks[offender]=0;n.currentPlayer=opp;n.freeBallPending=false;if(f.phase==="FINAL_COLOURS"&&f.finalColourIndex===5)Object.assign(n,decide(n));else if(f.phase==="RESPOT_BLACK"){n.status="COMPLETE";n.phase="COMPLETE";n.winner=opp;}});}
export function freeBall(f,enabled=true){if(f.status!=="ACTIVE"||f.phase!=="RED")throw Error("Free ball can only be marked when a red is on.");return action(f,enabled?"Free ball awarded":"Free ball cleared","",n=>{n.freeBallPending=!!enabled;});}
export function chooseRespot(f,player){if(f.status!=="RESPOT_REQUIRED"||![0,1].includes(Number(player)))throw Error("Respot selection is not available.");return action(f,"Respotted black: Player "+(Number(player)+1)+" to play","",n=>{n.currentPlayer=Number(player);n.status="ACTIVE";n.phase="RESPOT_BLACK";n.breaks=[0,0];});}
export function concede(f){if(f.status!=="ACTIVE")throw Error("Frame is not active.");return action(f,"Frame conceded","",n=>{n.winner=1-n.currentPlayer;n.status="COMPLETE";n.phase="COMPLETE";n.breaks[n.currentPlayer]=0;});}
export function correction(f,player,delta,reason){const p=Number(player),d=Number(delta),r=String(reason||"").trim().slice(0,160);if(f.status!=="ACTIVE"||![0,1].includes(p)||!Number.isInteger(d)||!d||!r)throw Error("Select player, whole-number adjustment and reason.");if(f.scores[p]+d<0)throw Error("Score cannot be negative.");return action(f,"Score correction",(d>0?"+":"")+d+" · "+r,n=>{n.scores[p]+=d;});}
export function undo(f){if(!f.events.length)throw Error("Nothing to undo.");const e=f.events[f.events.length-1];return {...f,...clone(e.before),events:f.events.slice(0,-1)};}
export function completeFrame(m){const f=m.currentFrame;if(f.status!=="COMPLETE"||f.resultSaved)return m;if(![0,1].includes(f.winner))throw Error("Completed frame has no winner.");const wins=[...m.framesWon];wins[f.winner]++;const results=[...m.frameResults,{frameNo:m.frameNo,scores:[...f.scores],winner:f.winner,winnerName:m.playerNames[f.winner],highestBreak:[...f.highestBreak],completedAt:new Date().toISOString()}];const n={...m,framesWon:wins,frameResults:results,currentFrame:{...f,resultSaved:true}};if(wins[f.winner]>=m.targetFrames){n.status="COMPLETE";n.endedAt=new Date().toISOString();}return n;}
export function nextFrame(m){if(m.status!=="ACTIVE"||m.currentFrame.status!=="COMPLETE")throw Error("Finish the frame first.");return {...m,frameNo:m.frameNo+1,currentFrame:createFrame(1-m.currentFrame.startPlayer)};}
