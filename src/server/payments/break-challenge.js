export const CHALLENGE_RULES_VERSION = '2027-01-01-one-game-60-minutes';
export const CHALLENGE_TEMPLATE = 'qclub_highest_break_registration_v1';
export function validateChallengeEntry(tags, customer) {
  if (tags.rules_version !== CHALLENGE_RULES_VERSION || tags.before_first_shot !== 'true' || tags.whatsapp_consent !== 'true') throw Object.assign(new Error('CHALLENGE_RULES_ACCEPTANCE_REQUIRED'), {status:400});
  if (!String(customer.name || '').trim() || !/^[6-9][0-9]{9}$/.test(String(customer.phone || ''))) throw Object.assign(new Error('INVALID_CHALLENGE_PLAYER'), {status:400});
  return {context:'break_challenge',rules_version:CHALLENGE_RULES_VERSION,before_first_shot:'true',whatsapp_consent:'true'};
}
export function challengePaymentTime(payments) {
  const matches = (Array.isArray(payments) ? payments : []).filter(p => p.payment_status === 'SUCCESS' && Number(p.payment_amount) === 500 && p.payment_currency === 'INR');
  const times = matches.map(p => Date.parse(p.payment_completion_time || p.payment_time)).filter(Number.isFinite);
  if (!times.length) throw Object.assign(new Error('CHALLENGE_PAYMENT_TIME_UNVERIFIED'), {status:409});
  return new Date(Math.min(...times)).toISOString();
}
export function registerChallenge(state, record, paidAt) {
  if (Number(record.expectedAmount)!==500 || record.currency!=='INR') throw new Error('CHALLENGE_AMOUNT_MISMATCH');
  const timestamp=Date.parse(paidAt);
  if (!Number.isFinite(timestamp)) throw new Error('CHALLENGE_PAYMENT_TIME_UNVERIFIED');
  const entries=state.breakChallengeRegistrations || [];
  const existing=entries.find(r=>r.orderId===record.order_id);
  if(existing)return existing;
  const entry={id:`HB-${record.order_id}`,orderId:record.order_id,name:record.customer_name,mobile:record.customer_phone,amount:500,paidAt:new Date(timestamp).toISOString(),expiresAt:new Date(timestamp+3600000).toISOString(),rulesVersion:CHALLENGE_RULES_VERSION,validity:'one_game_or_60_minutes_whichever_earlier',status:'paid',whatsappStatus:'pending'};
  state.breakChallengeRegistrations=[...entries,entry];
  return entry;
}
export function challengeTemplateParams(entry) {
  const format=value=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(value));
  return [entry.name,entry.id,format(entry.paidAt),format(entry.expiresAt)];
}
