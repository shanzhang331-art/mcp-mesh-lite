// Deterministic local relevance ranking; no external model or data transfer.
const normalize=s=>String(s??'').normalize('NFKC').replace(/([A-Z])([A-Z][a-z])/g,'$1 $2').replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase();
const words=s=>normalize(s).match(/[\p{L}\p{N}]+/gu)??[];
const aliases=[
 ['search','find','lookup','query','搜索','查找','查询','检索'],
 ['weather','forecast','天气','气象','预报'],
 ['map','maps','location','place','地图','位置','地点'],
 ['route','directions','navigation','路线','导航','交通'],
 ['file','document','文件','文档'],
 ['read','get','fetch','读取','获取'],
 ['write','create','add','创建','写入','新增'],
 ['delete','remove','删除','移除'],
 ['translate','translation','翻译'],
 ['price','cost','价格','费用'],
 ['review','reviews','rating','评论','评价','评分'],
 ['property','housing','realestate','房产','房源'],
 ['email','mail','邮件','邮箱'],
 ['calendar','schedule','日历','日程'],
 ['image','photo','picture','图片','照片']
];
function fuzzy(a,b){
 if(a.length<4||b.length<4||a.length>40||b.length>40||Math.abs(a.length-b.length)>1||!/^[a-z0-9]+$/.test(a+b))return false;
 if(a.length===b.length){const diff=[];for(let i=0;i<a.length;i++)if(a[i]!==b[i])diff.push(i);return diff.length===1||(diff.length===2&&diff[1]===diff[0]+1&&a[diff[0]]===b[diff[1]]&&a[diff[1]]===b[diff[0]]);}
 if(a.length>b.length)[a,b]=[b,a];let i=0,j=0,miss=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;}else{if(++miss>1)return false;j++;}}return miss+(b.length-j)<=1;
}
function queryTerms(query){
 const out=new Set();
 for(const w of words(query)){
  if(/[\p{Script=Han}]/u.test(w)){
   let remaining=w;
   const hits=aliases.flat().filter(x=>/[\p{Script=Han}]/u.test(x)&&w.includes(x)).sort((a,b)=>b.length-a.length);
   for(const h of hits)if(remaining.includes(h)){out.add(h);remaining=remaining.replace(h,' ');}
   for(const part of words(remaining))out.add(part);
  }else if(!['the','a','an','to','for','of','in','and','please'].includes(w))out.add(w);
 }
 return [...out].slice(0,24);
}
function scoreField(term,field,tokens,weight,allowFuzzy){
 if(tokens.includes(term))return weight*4;
 if(field.includes(term))return weight*2;
 const group=aliases.find(a=>a.includes(term));
 if(group&&group.some(a=>a!==term&&(tokens.includes(a)||(/[\p{Script=Han}]/u.test(a)&&field.includes(a)))))return weight*1.5;
 if(allowFuzzy&&tokens.some(t=>fuzzy(term,t)))return weight;
 return 0;
}
export function rankTools(entries,query,limit=20){
 const terms=queryTerms(query),phrase=normalize(query).trim();
 return Array.from(entries,(entry)=>{
  const t=entry.tool,n=normalize(t.name),description=normalize(t.description).slice(0,8000),title=normalize(t.title),schema=Object.keys(t.inputSchema?.properties??{}).slice(0,128).join(' ');
  const fields=[[n,words(n),5,true],[title,words(title),3,true],[description,words(description),1,false],[normalize(schema),words(schema),1,false]];
  let score=0,matched=0;
  for(const term of terms){const s=Math.max(...fields.map(([f,w,v,z])=>scoreField(term,f,w,v,z)));if(s){matched++;score+=s;}}
  if(terms.length&&matched===terms.length)score+=10;
  if(phrase&&n===phrase)score+=100;
  if(phrase&&phrase.length>2&&n.includes(phrase))score+=20;
  return {entry,score,matched};
 }).filter(x=>!terms.length||x.matched>0).sort((a,b)=>b.score-a.score||b.matched-a.matched||(a.entry.tool.name<b.entry.tool.name?-1:a.entry.tool.name>b.entry.tool.name?1:0)).slice(0,limit).map(x=>x.entry);
}
