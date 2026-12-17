type PrefixFrame = { kind: 'object' | 'array'; path: Array<string | number | undefined>; state: 'keyOrEnd' | 'key' | 'colon' | 'value' | 'valueOrEnd' | 'commaOrEnd'; keys: Set<string>; key?: string; index: number };

function utf8Bytes(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}

class DialoguePrefix {
  maxBytes: number;
  maxDepth: number;
  raw: string;
  bytes: number;
  stack: PrefixFrame[];
  root: boolean;
  closed: boolean;
  failed: boolean;
  mode: 'normal' | 'string' | 'primitive';
  partial: string;
  target: boolean;
  escape: boolean;
  unicode: string | null;
  high: string;
  keyString: boolean;
  primitive: string;

  constructor({maxBytes=256000,maxDepth=12}: { maxBytes?: number; maxDepth?: number }={}){this.maxBytes=maxBytes;this.maxDepth=maxDepth;this.raw='';this.bytes=0;this.stack=[];this.root=false;this.closed=false;this.failed=false;this.mode='normal';this.partial='';this.target=false;this.escape=false;this.unicode=null;this.high='';this.keyString=false;this.primitive='';}
  fail(): never {this.failed=true;throw Object.assign(Error('模型返回的流式台词结构无效，本次回复已中断。'),{code:'invalid-stream-prefix'});}
  path(): Array<string | number | undefined> {const frame=this.stack.at(-1);if(!frame){if(this.root)this.fail();return [];}if(frame.kind==='object'){if(frame.state!=='value')this.fail();return [...frame.path,frame.key];}if(!['value','valueOrEnd'].includes(frame.state))this.fail();return [...frame.path,frame.index];}
  consume(){const frame=this.stack.at(-1);if(!frame){this.root=true;return;}frame.state='commaOrEnd';if(frame.kind==='array')frame.index++;}
  push(chunk: string): string {
    if(this.closed||this.failed)throw Error('stream-closed');
    if(typeof chunk!=='string')this.fail();
    this.bytes+=utf8Bytes(chunk);if(this.bytes>this.maxBytes)this.fail();this.raw+=chunk;
    let output='';
    const decoded=(char: string)=>{
      const code=char.charCodeAt(0);
      if(this.high){if(code<0xdc00||code>0xdfff)this.fail();char=this.high+char;this.high='';}
      else if(code>=0xd800&&code<=0xdbff){this.high=char;return;}
      else if(code>=0xdc00&&code<=0xdfff)this.fail();
      this.partial+=char;if(this.target)output+=char;
    };
    for(let index=0;index<chunk.length;index++){
      const char=chunk[index];
      if(this.mode==='string'){
        if(this.unicode!==null){if(!/[a-fA-F0-9]/.test(char))this.fail();this.unicode+=char;if(this.unicode.length===4){const value=String.fromCharCode(parseInt(this.unicode,16));this.unicode=null;decoded(value);}continue;}
        if(this.escape){this.escape=false;if(char==='u'){this.unicode='';continue;}const escapes: Record<string,string>={'"':'"','\\':'\\','/':'/','b':'\b','f':'\f','n':'\n','r':'\r','t':'\t'};if(!Object.hasOwn(escapes,char))this.fail();decoded(escapes[char]);continue;}
        if(char==='\\'){this.escape=true;continue;}
        if(char==='"'){
          if(this.high)this.fail();this.mode='normal';const frame=this.stack.at(-1);
          if(this.keyString){if(!frame)throw new TypeError();if(frame.keys.has(this.partial))this.fail();frame.keys.add(this.partial);frame.key=this.partial;frame.state='colon';}
          else this.consume();
          this.target=false;continue;
        }
        if(char.charCodeAt(0)<32)this.fail();decoded(char);continue;
      }
      if(this.mode==='primitive'){
        if(!/[\s,\]}]/.test(char)){this.primitive+=char;continue;}
        try{const value: unknown=JSON.parse(this.primitive);if(value!==null&&typeof value==='object')this.fail();}catch{this.fail();}
        this.mode='normal';this.consume();index--;continue;
      }
      if(/\s/.test(char))continue;
      const frame=this.stack.at(-1);
      if(char==='"'){
        this.keyString=frame?.kind==='object'&&['key','keyOrEnd'].includes(frame.state);
        const path=this.keyString?[]:this.path();this.target=path.length===3&&path[0]==='segments'&&Number.isInteger(path[1])&&path[2]==='text';
        this.partial='';this.mode='string';continue;
      }
      if(char==='{'||char==='['){const path=this.path();if(!this.root&&char!=='{')this.fail();this.consume();this.stack.push({kind:char==='{'?'object':'array',path,state:char==='{'?'keyOrEnd':'valueOrEnd',keys:new Set(),index:0});if(this.stack.length>this.maxDepth)this.fail();continue;}
      if(char==='}'||char===']'){
        if(!frame||frame.kind!==(char==='}'?'object':'array')||!['keyOrEnd','valueOrEnd','commaOrEnd'].includes(frame.state))this.fail();this.stack.pop();continue;
      }
      if(char===':'){if(frame?.kind!=='object'||frame.state!=='colon')this.fail();frame.state='value';continue;}
      if(char===','){if(!frame||frame.state!=='commaOrEnd')this.fail();frame.state=frame.kind==='object'?'key':'value';continue;}
      this.path();this.mode='primitive';this.primitive=char;
    }
    return output;
  }
  finish(): unknown {
    if(this.closed||this.failed)throw Error('stream-closed');
    if(this.mode!=='normal'||this.stack.length||!this.root)this.fail();
    let value: unknown;
    try{
      value=JSON.parse(this.raw);
      if(!value||typeof value!=='object'||Array.isArray(value))this.fail();
      const segments=(value as {segments?: unknown}).segments;
      if(!Array.isArray(segments)||segments.length<1||segments.length>100||segments.some(segment=>!segment||typeof segment!=='object'||Array.isArray(segment)||typeof segment.text!=='string'||!segment.text.trim()))this.fail();
    }catch{this.fail();}
    this.closed=true;return value;
  }
}

class StreamDialogueFilter {
  options: { maxBytes?: number; maxDepth?: number };
  mode: 'detect' | 'plain' | 'json';
  lead: string;
  prefix: DialoguePrefix | null;
  emitted: boolean;
  done: boolean;

  constructor(options: { maxBytes?: number; maxDepth?: number }={}){this.options=options;this.mode='detect';this.lead='';this.prefix=null;this.emitted=false;this.done=false;}
  push(chunk: string): string {
    if(typeof chunk!=='string'||!chunk||this.done)return '';
    if(this.mode==='plain'){this.emitted=true;return chunk;}
    if(this.mode==='detect'){
      this.lead+=chunk;
      const trimmed=this.lead.replace(/^\s+/,'');
      if(!trimmed)return '';
      if(trimmed.startsWith('```')){
        const newline=trimmed.indexOf('\n');
        if(newline<0)return '';
        const rest=trimmed.slice(newline+1).replace(/^\s+/,'');
        if(!rest)return '';
        if(rest[0]==='{'){this.mode='json';this.prefix=new DialoguePrefix(this.options);return this._pushJson(rest);}
        this.mode='plain';this.emitted=true;return rest;
      }
      if(trimmed[0]==='`'&&trimmed.length<3)return '';
      if(trimmed[0]==='{'){this.mode='json';this.prefix=new DialoguePrefix(this.options);return this._pushJson(trimmed);}
      this.mode='plain';this.emitted=true;return this.lead;
    }
    return this._pushJson(chunk);
  }
  _pushJson(chunk: string): string {
    if(!this.prefix||this.done)return '';
    if(this.prefix.root&&!this.prefix.stack.length){this.done=true;return '';}
    try{
      const output=this.prefix.push(chunk);
      if(output)this.emitted=true;
      if(this.prefix.root&&!this.prefix.stack.length)this.done=true;
      return output;
    }catch{
      if(this.prefix.root&&!this.prefix.stack.length){this.done=true;return '';}
      if(!this.emitted){const fallback=this.prefix.raw;this.prefix=null;this.mode='plain';this.emitted=true;return fallback;}
      this.done=true;return '';
    }
  }
  finish(): null {this.done=true;return null;}
}

export { DialoguePrefix, StreamDialogueFilter };
