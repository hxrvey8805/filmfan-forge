// The chat implementation is retained for a future separately reviewed release.
// Smart Lists have their own endpoint and are deliberately unaffected.
export const COMPANION_CHAT_ENABLED = false;
export function retiredCompanionResponse() {
  return new Response(JSON.stringify({error:'AI chat is not available in this version of CineGeek.',code:'companion_retired',questionUsed:false}),{
    status:410,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type'}});
}
