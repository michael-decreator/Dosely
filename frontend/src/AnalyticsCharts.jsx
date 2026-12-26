import {useMemo,useState,useId} from "react";
import "./SearchAnalytics.css";
const cash=(n,c)=>n==null?"Not available":c+" "+(n/100).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const count=n=>Number(n||0).toLocaleString("en-GH");
const date=v=>new Date(v+"T00:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});
const iso=d=>d.toISOString().slice(0,10);
const colors=["#16836c","#4479c1","#c68c3c","#8876bc","#7792a1"];
export function PeriodPresets({range,onChange}){
 const now=new Date(),to=iso(now),ago=n=>{const d=new Date(now);d.setUTCDate(d.getUTCDate()-n);return iso(d);};
 return <div className="ds-chart-tabs" aria-label="Report period">{[["Last 7 days",ago(6)],["Last 30 days",ago(29)],["This month",to.slice(0,7)+"-01"]].map(([title,from])=><button key={title} type="button" aria-pressed={range.from===from&&range.to===to} onClick={()=>onChange({from,to})}>{title}</button>)}</div>;
}
function ChartCard({title,description,action,children}){
 return <section className="panel biz-panel ds-chart-card"><div className="biz-panel-title ds-chart-title"><div><h2>{title}</h2>{description&&<small className="muted">{description}</small>}</div>{action}</div>{children}</section>;
}
function Toggle({choices,value,onChange,label}){
 return <div className="ds-chart-tabs" aria-label={label}>{choices.map(([key,text])=><button key={key} type="button" aria-pressed={value===key} onClick={()=>onChange(key)}>{text}</button>)}</div>;
}
// The same keyboard-accessible plot handles monetary amounts (including negative net sales) and counts.
function Plot({rows,series,format,axisLabel="Chart",bar=false}){
 const [focus,setFocus]=useState(null),uid=useId();
 const w=720,h=236,left=88,right=20,top=16,bottom=37,iw=w-left-right,ih=h-top-bottom;
 const numbers=rows.flatMap(r=>series.map(s=>r[s.key]??0)),hi=Math.max(1,...numbers),lo=Math.min(0,...numbers),span=hi-lo;
 const x=i=>left+iw*(i+.5)/Math.max(1,rows.length),y=v=>top+ih*(hi-v)/span;
 const axisFormat=v=>{const full=format(v);if(full.length<=12)return full;const prefix=full.match(/^[A-Z]{3} /)?.[0]||"";return prefix+(prefix?v/100:v).toLocaleString("en-GH",{notation:"compact",maximumFractionDigits:1});};
 const ticks=Array.from({length:5},(_,i)=>lo+span*i/4),idx=Math.max(0,Math.min(rows.length-1,focus??rows.length-1)),picked=rows[idx],base=y(0);
 const sample=new Set(Array.from({length:Math.min(6,rows.length)},(_,i)=>Math.round(i*(rows.length-1)/Math.max(1,Math.min(6,rows.length)-1))));
 if(!rows.length)return <p className="biz-empty">No records in this period.</p>;
 return <div className="ds-plot">
 <div className="ds-plot-summary" aria-live="polite"><strong>{picked.label}</strong><div>{series.map(s=><span key={s.key}><i style={{background:s.color}}/>{s.label} <b>{format(picked[s.key]??0)}</b></span>)}</div></div>
 <svg className="ds-plot-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={axisLabel} >
 <defs>{series.map(s=><linearGradient id={uid+s.key} key={s.key} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={s.color} stopOpacity=".21"/><stop offset="100%" stopColor={s.color} stopOpacity=".02"/></linearGradient>)}</defs>
 {ticks.map((v,i)=><g key={i}><line x1={left} x2={w-right} y1={y(v)} y2={y(v)} stroke="#e1e9e8" strokeDasharray="4 4"/><text x={left-7} y={y(v)+4} textAnchor="end">{axisFormat(v)}</text></g>)}
 {lo<0&&<line x1={left} x2={w-right} y1={base} y2={base} stroke="#91a39d"/>}
 {series.map((s,n)=>{
 const path=rows.map((r,i)=>(i?"L":"M")+x(i)+","+y(r[s.key]??0)).join(" ");
 if(bar){const bw=Math.min(24,iw/rows.length/(series.length+1));return <g key={s.key}>{rows.map((r,i)=><rect key={i} x={x(i)+(n-series.length/2)*bw} y={Math.min(base,y(r[s.key]??0))} width={bw-1} height={Math.abs(y(r[s.key]??0)-base)} rx="3" fill={s.color} opacity={focus===null||idx===i ? .95 : .57}/>)}</g>;}
 return <g key={s.key}><path d={path+" L"+x(rows.length-1)+","+base+" L"+x(0)+","+base+" Z"} fill={`url(#${uid+s.key})`}/><path d={path} stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" fill="none"/>{rows.length===1&&<circle cx={x(0)} cy={y(rows[0][s.key]??0)} r="4" fill={s.color}/>}</g>;
 })}
 <line x1={x(idx)} x2={x(idx)} y1={top} y2={h-bottom} stroke="#78948b" strokeDasharray="3 3"/>{!bar&&series.map(s=><circle key={s.key} cx={x(idx)} cy={y(picked[s.key]??0)} r="4.5" fill={s.color} stroke="white" strokeWidth="2"/>)}
 {rows.map((r,i)=><g key={i}>{sample.has(i)&&<text x={x(i)} y={h-bottom+19} textAnchor="middle">{r.short??r.label}</text>}<rect x={left+iw*i/rows.length} y={top} width={iw/rows.length} height={ih} fill="transparent" onPointerEnter={()=>setFocus(i)} onClick={()=>setFocus(i)}><title>{r.label+" · "+series.map(s=>s.label+": "+format(r[s.key]??0)).join(" · ")}</title></rect></g>)}
 </svg>
 <label className="ds-chart-scrubber"><span>Explore {axisLabel.toLowerCase()}</span><input aria-label={"Explore "+axisLabel} type="range" min="0" max={rows.length-1} value={idx} onChange={e=>setFocus(Number(e.target.value))} disabled={rows.length===1}/></label>
 </div>;
}
export function RevenueTrend({data,staff}){
 const [mode,setMode]=useState("gross");
 const rows=useMemo(()=>{const days=new Map((data.daily||[]).map(r=>[r.day,r])),expense=new Map((data.expenseDaily||[]).map(r=>[r.day,r.expenses]));const result=[];let d=new Date(data.from+"T00:00:00Z");while(Number.isFinite(+d)&&iso(d)<=data.to&&result.length<366){const day=iso(d),r=days.get(day)||{};result.push({day,label:date(day),short:day.slice(5),gross:(r.revenue||0)+(r.refunds||0),net:r.revenue||0,refunds:r.refunds||0,transactions:r.transactions||0,expenses:expense.get(day)||0});d.setUTCDate(d.getUTCDate()+1);}return result;},[data]);
 const series=mode==="gross"?[{key:"gross",label:"Gross sales",color:colors[0]},...(!staff?[{key:"expenses",label:"Total spending",color:colors[2]}]:[])]:[{key:mode,label:mode==="net"?"Net sales":mode==="refunds"?"Refunds":"Transactions",color:mode==="refunds"?"#be6262":colors[0]}];
 return <ChartCard title={staff?"My gross sales trend":"Gross sales & expenses"} description="Select a measure, then explore individual dates." action={<Toggle label="Sales measure" value={mode} onChange={setMode} choices={[["gross",staff?"Gross":"Sales & spending"],["net","Net sales"],["refunds","Refunds"],["transactions","Transactions"]]}/>}>
 <Plot key={data.from+data.to+mode} rows={rows} series={series} format={mode==="transactions"?count:n=>cash(n,data.currency)} axisLabel="Daily trend"/>
 <details className="biz-chart-details"><summary>Daily totals</summary><div className="biz-table-scroll"><table className="biz-table"><thead><tr><th>Date</th><th>Gross sales</th><th>Net sales</th><th>Refunds</th>{!staff&&<th>Total spending</th>}</tr></thead><tbody>{rows.map(r=><tr key={r.day}><td>{date(r.day)}</td><td>{cash(r.gross,data.currency)}</td><td>{cash(r.net,data.currency)}</td><td>{cash(r.refunds,data.currency)}</td>{!staff&&<td>{cash(r.expenses,data.currency)}</td>}</tr>)}</tbody></table></div></details>
 </ChartCard>;
}
export function PaymentChart({data,action}){
 const [selected,setSelected]=useState(null),methods=[...new Set(["Cash","Mobile money","Card","Other",...(data.methods||[]).map(m=>m.payment)])].map((name,i)=>{const m=(data.methods||[]).find(x=>x.payment===name);return {...m,name,transactions:m?.transactions||0,total:m?.total||0,color:colors[i%colors.length]};}),total=methods.reduce((n,m)=>n+m.transactions,0);
 let start=0;const d=methods.find(m=>m.name===selected);
 return <ChartCard title="Payment breakdown" description="Share of completed transactions by payment method; amounts are net of refunds." action={action}>
 <div className="ds-donut-layout"><div className="ds-donut"><svg viewBox="0 0 120 120" role="img" aria-label="Payment method transaction shares"><circle cx="60" cy="60" r="44" fill="none" stroke="#edf2f1" strokeWidth="18"/>{total>0&&methods.map(m=>{const length=100*m.transactions/total,offset=start;start+=length;return length>0&&<circle key={m.name} cx="60" cy="60" r="44" pathLength="100" fill="none" stroke={m.color} strokeWidth={selected===m.name?21:18} strokeDasharray={length+" "+(100-length)} strokeDashoffset={-offset} transform="rotate(-90 60 60)" onClick={()=>setSelected(m.name)} style={{cursor:"pointer",opacity:selected&&selected!==m.name ? .55 : 1}}><title>{m.name}: {m.transactions} transactions</title></circle>;})}</svg><div><strong>{count(d?d.transactions:total)}</strong><small>{d?d.name:"Transactions"}</small></div></div>
 <div className="ds-payment-list">{methods.map(m=><button type="button" key={m.name} aria-pressed={selected===m.name} onClick={()=>setSelected(selected===m.name?null:m.name)}><span><i style={{background:m.color}}/>{m.name}<small>{count(m.transactions)} sales</small></span><b>{cash(m.total,data.currency)}</b></button>)}</div></div>
 {d&&<div className="ds-chart-readout">{d.name}: {total?Math.round(100*d.transactions/total):0}% of transactions · {cash(d.total,data.currency)} net collected.</div>}
 </ChartCard>;
}
function RankedBars({rows,format,description}){
 const [selected,setSelected]=useState(null),max=Math.max(1,...rows.map(r=>Math.abs(r.value??0)));
 return <><p className="muted ds-chart-note">{description}</p>{!rows.length?<p className="biz-empty">No records in this period.</p>:<div className="ds-ranks">{rows.map(r=><button type="button" key={r.id} aria-pressed={selected===r.id} onClick={()=>setSelected(selected===r.id?null:r.id)}><div><span>{r.label}{r.sub&&<small>{r.sub}</small>}</span><strong>{format(r.value)}</strong></div><span className="ds-rank-track"><i className={r.value<0?"negative":""} style={{width:(r.value==null?0:100*Math.abs(r.value)/max)+"%",background:r.color}}/></span>{selected===r.id&&r.detail&&<small className="ds-rank-detail">{r.detail}</small>}</button>)}</div>}</>;
}
export function FinancialBreakdown({data}){
 const [mode,setMode]=useState("result"),c=data.currency;
 const rows=(mode==="result"?[["sales","Net revenue",data.revenue],["cost","Recorded item costs",data.cost],["gross","Gross result",data.gross_profit],["operating","Operating costs",data.operating_expenses??data.expenses],["net","Net result",data.net_profit]]:[["operating","Operating spending",data.operating_expenses??data.expenses],["supplier","Supplier spending",data.supplier_spending??0]]).map(([id,label,value])=>({id,label,value,detail:value==null?"Purchase costs are missing; result unavailable.":cash(value,c),color:id==="cost"||id==="operating"||id==="supplier"?colors[2]:undefined}));
 return <ChartCard title="Financial performance" action={<Toggle label="Financial view" value={mode} onChange={setMode} choices={[["result","Profit"],["spend","Spending"]]}/>}>
 <RankedBars rows={rows} format={n=>cash(n,c)} description={mode==="result"?"Recorded revenue less item costs and operating costs. Supplier payments are not subtracted twice.":"Recorded cash spending, separated by type."}/>
 </ChartCard>;
}
export function DetailedCharts({load,range,currency}){
 const [productMode,setProductMode]=useState("gross"),[hourMode,setHourMode]=useState("sales");
 if(load.loading)return <p className="muted">Loading detailed analytics…</p>;
 if(load.error)return <section className="panel biz-panel"><p>Detailed analytics could not load. <button className="secondary-button" onClick={load.refresh}>Retry analytics</button></p></section>;
 const d=load.data;if(!d||d.from!==range.from||d.to!==range.to)return null;
 const rows=(d.products||[]).filter(r=>r.currency===currency).sort((a,b)=>b[productMode]-a[productMode]).slice(0,8).map(r=>({id:r.id,label:r.name,sub:r.sku,value:r[productMode],detail:count(r.units)+" sold · "+count(r.refunded_units)+" refunded · "+cash(r.gross,currency)+" gross line sales"}));
 const hours=Array.from({length:24},(_,i)=>{const hour=String(i).padStart(2,"0"),r=(d.hourly||[]).find(r=>r.hour===hour&&r.currency===currency);return {label:hour+":00–"+hour+":59",short:hour+":00",sales:r?.sales||0,gross:r?.gross||0};});
 const employees=(d.employee||[]).filter(r=>r.currency===currency).slice(0,8).map(r=>({id:r.id,label:r.name,sub:r.employee,value:r.net,detail:count(r.sales)+" completed sales · "+cash(r.refunded,currency)+" refunds"}));
 return <div className="ds-analytics-grid">
 <ChartCard title="Top-selling products" action={<Toggle label="Product ranking" value={productMode} onChange={setProductMode} choices={[["gross","Sales value"],["units","Units"]]}/>}>
 <RankedBars key={productMode} rows={rows} format={productMode==="units"?count:n=>cash(n,currency)} description={"Top 8 of up to "+(d.limit||100)+" reported product records in "+currency+". Gross line sales exclude sale-level discounts and are before refunds."}/>
 </ChartCard>
 <ChartCard title="Busiest selling hours" description="Sales by hour of day (Ghana / UTC), across the selected period." action={<Toggle label="Hourly measure" value={hourMode} onChange={setHourMode} choices={[["sales","Transactions"],["gross","Gross sales"]]}/>}>
 <Plot key={range.from+range.to+hourMode} rows={hours} series={[{key:hourMode,label:hourMode==="sales"?"Transactions":"Gross sales",color:colors[1]}]} format={hourMode==="sales"?count:n=>cash(n,currency)} axisLabel="Selling hours" bar/>
 </ChartCard>
 <ChartCard title="Sales by employee" description="Net sales attributed to the original cashier, after refunds.">
 <RankedBars rows={employees} format={n=>cash(n,currency)} description="Top 8 reported cashiers by net sales in the selected currency."/>
 </ChartCard>
 </div>;
}
