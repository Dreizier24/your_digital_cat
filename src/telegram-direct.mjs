import { Agent } from 'node:https';
import { isIP } from 'node:net';
import nodeFetch from 'node-fetch';

export function telegramDirect(ip, fetcher=nodeFetch) {
  const parts=String(ip).split('.').map(Number);
  const [a,b]=parts;
  if(isIP(ip)!==4 || a===0 || a===10 || a===127 || a>=224 ||
    a===169&&b===254 || a===172&&b>=16&&b<=31 || a===192&&b===168 || a===100&&b>=64&&b<=127) {
    throw new Error('TELEGRAM_API_IPV4 должен содержать публичный IPv4 API Telegram.');
  }
  const agent=new Agent({
    keepAlive:true,maxSockets:4,maxFreeSockets:2,
    lookup(hostname,options,callback) {
      if(hostname!=='api.telegram.org')return callback(new Error('Unexpected API hostname'));
      if(options?.all)callback(null,[{address:ip,family:4}]);
      else callback(null,ip,4);
    },
  });
  const request=(url,options={})=>{
    const target=new URL(url);
    if(target.protocol!=='https:' || target.hostname!=='api.telegram.org' || target.port && target.port!=='443') {
      throw new Error('Direct API transport accepts only https://api.telegram.org');
    }
    // Keep the API hostname for SNI/certificate verification. Only DNS lookup
    // changes for this agent; neither OS DNS nor other processes are modified.
    return fetcher(url,{...options,agent,redirect:'error'});
  };
  request.close=()=>agent.destroy();
  return {request,mode:'прямое подключение (резервный IPv4 Telegram)'};
}
