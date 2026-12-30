const MIN_TOKENS=1,MAX_TOKENS=Number.MAX_SAFE_INTEGER,DEFAULT_CHAT_TOKENS=20000,DEFAULT_PLAN_TOKENS=10000,DEFAULT_PLAN_TIMEOUT=12000;
function outputLimit(value=DEFAULT_CHAT_TOKENS){
  if(!Number.isSafeInteger(value)||value<MIN_TOKENS)throw new Error('最高输出额度须为可精确保存的正整数 token。');
  return value;
}
function planningLimit(value=DEFAULT_PLAN_TOKENS){return outputLimit(value);}
function planningTimeout(value=DEFAULT_PLAN_TIMEOUT){
  if(!Number.isInteger(value)||value<1000||value>600000)throw new Error('规划等待时间须为 1000–600000 之间的整数毫秒。');
  return value;
}
// These protocols count reasoning and final text against max_output_tokens.
// Keep explicit limits, including the user-selected ceiling, intact.
export function sharesThinkingBudget(provider: unknown) {
  return provider === 'responses' || provider === 'interactions';
}
function outputBudget({config={},text='',history=[],images=[],mode='chat',maxTokens}: {
  config?: {maxOutputTokens?: number; allowSkip?: boolean; model?: string; provider?: string};
  text?: string;
  history?: Array<{role: string; content?: unknown}>;
  images?: unknown[];
  mode?: string;
  maxTokens?: number;
}={}){
  const limit=mode==='chat'?outputLimit(config.maxOutputTokens):2048;
  if(typeof maxTokens==='number'&&Number.isFinite(maxTokens))return {tokens:Math.max(1,Math.min(limit,Math.floor(maxTokens))),reason:'explicit',limit};
  if(mode!=='chat')return {tokens:mode==='touch'?160:400,reason:mode,limit};
  const userHistory=history.slice(-12).filter(row=>row.role==='user');
  let prompt=String(config.allowSkip?userHistory.at(-1)?.content||'':text).slice(-4000);
  if(prompt.length<80&&/继续|接着|展开|详细点|再说|go on|continue|more detail/i.test(prompt)){
    const previous=userHistory.at(config.allowSkip?-2:-1);
    prompt=String(previous?.content||'').slice(-2000)+'\n'+prompt;
  }
  let tokens=512,reason='short';
  const complex=prompt.length>300||/```|逐步|一步一步|推导|论证|详细分析|深入分析|完整方案|完整代码|多种方案|step.by.step|derive|in.depth|full (?:plan|code)/i.test(prompt)||(prompt.match(/[?？]/g)||[]).length>=3;
  const reserve=sharesThinkingBudget(config.provider)||/deepseek|reason|thinking|(?:^|[\s/_.-])o[1-9](?:$|[\s/_.-])/i.test(config.model||'');
  if(complex||reserve){tokens=limit;reason=complex?'complex':'model-reserve';}
  else if(prompt.length>60||images.length||/解释|为什么|为何|怎么|如何|区别|比较|对比|步骤|建议|分析|详细|展开|explain|why|how|compare|detail/i.test(prompt)){tokens=1024;reason='explanation';}
  return {tokens:Math.min(tokens,limit),reason,limit};
}
export { MIN_TOKENS, MAX_TOKENS, DEFAULT_CHAT_TOKENS, DEFAULT_PLAN_TOKENS, DEFAULT_PLAN_TIMEOUT, outputLimit, planningLimit, planningTimeout, outputBudget };
