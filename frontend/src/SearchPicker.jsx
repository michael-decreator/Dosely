import {useEffect,useId,useMemo,useRef,useState} from "react";
import "./SearchAnalytics.css";

const normal=v=>String(v??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const compact=v=>normal(v).replace(/ /g,"");
function distance(a,b){
 if(Math.abs(a.length-b.length)>1)return 2;
 let prev=Array.from({length:b.length+1},(_,i)=>i),older;
 for(let i=1;i<=a.length;i++){
  const row=[i];for(let j=1;j<=b.length;j++){row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+Number(a[i-1]!==b[j-1]));if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])row[j]=Math.min(row[j],older[j-2]+1);}
  older=prev;prev=row;
 }
 return prev[b.length];
}
export function searchScore(option,query){
 const q=normal(query);if(!q)return 0;
 const primary=normal(option.label),code=compact(option.code),cq=compact(q);
 const fields=[primary,...(option.terms||[]).map(normal)].filter(Boolean);
 if(code&&code===cq)return -10;
 if(primary===q)return -8;
 if(primary.startsWith(q)||code&&code.startsWith(cq))return -5;
 if(fields.some(s=>s.includes(q)||compact(s).includes(cq)))return -3;
 const words=fields.join(" ").split(/\s+/),parts=q.split(" ");
 // Numbers and strengths are literal only. A typo never silently selects a product.
 const score=parts.map(p=>words.some(w=>w.includes(p))?0:/^\p{L}{4,}$/u.test(p)&&words.some(w=>/^\p{L}+$/u.test(w)&&distance(p,w)<=1)?1:Infinity);
 return score.every(Number.isFinite)?score.reduce((a,b)=>a+b,0)+1:Infinity;
}
export const matchingSearch=(option,q)=>Number.isFinite(searchScore(option,q));
export function rankSearch(options,q){
 return options.map((o,index)=>({o,index,score:searchScore(o,q)})).filter(x=>Number.isFinite(x.score)).sort((a,b)=>a.score-b.score||a.o.label.localeCompare(b.o.label,undefined,{numeric:true})||a.index-b.index).map(x=>x.o);
}
export function productOption(i,money){
 const confirmedEmpty=i.available===0,unavailable=i.available!==null&&i.sellable===0;
 return {unavailable,value:i.id,label:i.product_name+(i.variant?" · "+i.variant:""),code:i.sku,terms:[i.sku,i.category_name,i.product_name,i.variant],detail:[i.sku,i.category_name,confirmedEmpty?"Out of stock":unavailable?"No sellable stock":typeof i.sellable==="number"?i.sellable+" available":null].filter(Boolean).join(" · "),trailing:money?money(i.price_minor):undefined};
}

export function SearchPicker({label,options,value,onChange,placeholder="Type to search…",required=false,disabled=false,optional=false,inputRef}){
 const id=useId(),ref=useRef(null),listRef=useRef(null),[query,setQuery]=useState(""),[open,setOpen]=useState(false),[active,setActive]=useState(-1);
 const selected=options.find(o=>String(o.value)===String(value)&&value!=="");
 const matches=useMemo(()=>rankSearch(options,selected?"":query),[options,selected,query]);
 const shown=open&&!disabled;
 useEffect(()=>{ref.current?.setCustomValidity(required&&!selected?"Choose an item from the suggestions.":"");},[required,selected]);
 useEffect(()=>{if(shown&&active>=0)listRef.current?.children[active]?.scrollIntoView?.({block:"nearest"});},[active,shown]);
 function choose(o){onChange(o.value);setQuery("");setOpen(false);setActive(-1);}
 function clear(){onChange("");setQuery("");setActive(-1);ref.current?.focus();setOpen(true);}
 function keyboard(e){
  if(e.key==="Escape"&&shown){e.preventDefault();setOpen(false);setActive(-1);}
  else if(e.key==="ArrowDown"||e.key==="ArrowUp"){
   e.preventDefault();setOpen(true);setActive(n=>matches.length?(e.key==="ArrowDown"?Math.min(n+1,matches.length-1):n<0?matches.length-1:Math.max(0,n-1)):-1);
  }else if(e.key==="Enter"&&shown){e.preventDefault();if(active>=0&&matches[active])choose(matches[active]);}
 }
 return <div className="field ds-search-field"><label htmlFor={id}>{label}</label><div className="ds-picker">
  <div className="ds-picker-control"><span className="ds-search-symbol" aria-hidden="true"/><input id={id} ref={el=>{ref.current=el;if(inputRef)inputRef.current=el;}} role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={id+"-list"} aria-activedescendant={shown&&active>=0&&matches[active]?id+"-option-"+active:undefined} aria-required={required} autoComplete="off" disabled={disabled} placeholder={placeholder} value={selected?.label??query} onFocus={e=>{setOpen(true);setActive(-1);if(selected)e.target.select();}} onClick={()=>setOpen(true)} onBlur={()=>{setOpen(false);setActive(-1);}} onKeyDown={keyboard} onChange={e=>{setQuery(e.target.value);if(value!=="")onChange("");setOpen(true);setActive(-1);}}/>
  {(query||selected)&&!disabled&&<button type="button" className="ds-picker-clear" aria-label={"Clear "+label} onMouseDown={e=>e.preventDefault()} onClick={clear}>×</button>}
  <span className="ds-picker-chevron" aria-hidden="true">⌄</span></div>
  {shown&&<div className="ds-suggestions"><div className="ds-suggestion-header" aria-live="polite">{matches.length} {matches.length===1?"match":"matches"}{query?"":" · Type to filter"}</div><ul id={id+"-list"} ref={listRef} role="listbox" aria-label={label+" suggestions"}>{matches.map((o,n)=><li key={o.value} id={id+"-option-"+n} role="option" aria-selected={selected?.value===o.value} className={(n===active?"highlighted ":"")+(o.unavailable?"ds-stock-empty":"")} onMouseDown={e=>e.preventDefault()} onMouseEnter={()=>setActive(n)} onClick={()=>choose(o)}><span><strong>{o.label}</strong>{o.detail&&<small>{o.detail}</small>}</span>{o.trailing&&<b>{o.trailing}</b>}</li>)}</ul>{!matches.length&&<p className="ds-picker-empty">No matching items. Try a shorter name or item code.</p>}{optional&&<button type="button" className="ds-picker-none" onMouseDown={e=>e.preventDefault()} onClick={()=>{onChange("");setQuery("");setOpen(false);}}>Not specified</button>}</div>}
 </div></div>;
}
