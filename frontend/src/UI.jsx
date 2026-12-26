import { forwardRef } from "react";

// A real HTML select: values, validation, labels and change events remain native.
export const Select = forwardRef(function Select({className="", ...props}, ref) {
  return <select ref={ref} className={("dosely-select "+className).trim()} {...props}/>;
});

const paths = {
  overview:<><rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/></>,
  cart:<><path d="M2 3h3l3 13h11l3-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></>,
  chart:<><path d="M3 3v18h18M7 15l5-5 4 3 5-7"/><path d="M17 6h4v4"/></>,
  receipt:<><path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8M8 12h8M8 16h4"/></>,
  people:<><circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m1 4a5 5 0 0 1 4 5"/></>,
  box:<><path d="m12 3 9 5-9 5-9-5 9-5ZM3 8v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5"/></>,
  bell:<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/></>,
  alert:<><path d="M12 3 2 20h20L12 3zM12 9v5M12 17h.01"/></>,
  truck:<><path d="M3 5h12v13H3zM15 9h4l3 4v5h-7"/><circle cx="7" cy="19" r="2"/><circle cx="18" cy="19" r="2"/></>,
  check:<><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2m-6 9 2 2 4-5"/></>,
  report:<><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 16v-4m4 4V8m4 8v-6"/></>,
  cash:<><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M5 12h1m12 0h1"/></>,
  wallet:<><path d="M20 8V5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16v-5"/><rect x="14" y="8" width="8" height="8" rx="1.5"/><path d="M17 12h1"/></>,
  clock:<><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  shield:<><path d="m12 2 8 4v7c0 4-4 7-8 9-4-2-8-5-8-9V6zM8 12l3 3 5-6"/></>,
  mail:<><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 6 10 7 10-7"/></>,
  backup:<><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/></>,
  user:<><circle cx="12" cy="7" r="4"/><path d="M4 22v-3a8 8 0 0 1 16 0v3"/></>,
  calendar:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M8 14h3m3 3h3"/></>,
  exit:<><path d="M10 4H4v16h6m3-12 4 4-4 4m-5-4h13"/></>
};
const navigation = {
  overview:"overview",pos:"cart","daily-sales":"calendar",sales:"receipt",customers:"people",inventory:"box","stock-alerts":"alert",suppliers:"truck",reconcile:"check","stock-report":"report","cash-reconcile":"cash",expenses:"wallet",financial:"chart",reports:"report",employees:"people",activity:"clock",shared:"shield",notifications:"mail",backups:"backup",profile:"user"
};
export function Icon({name="overview",size=18}) {
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]||paths.overview}</svg>;
}
export function NavIcon({target}) {return <Icon name={navigation[target]||"overview"}/>;}
export function MetricIcon({label=""}) {
  const t=String(label).toLowerCase();
  const icon=/expir|time zone|next|daily|last host/.test(t)?"calendar":/low.stock|difference|denial|unverified|warning/.test(t)?"alert":/supplier|spending|expense|cost/.test(t)?"wallet":/sales|profit|revenue|result|value|price/.test(t)?"chart":/team|account|employee|invitation/.test(t)?"people":/email|report schedule/.test(t)?"mail":/backup|database|saved copies/.test(t)?"backup":/receipt|refund|transaction/.test(t)?"receipt":/stock|product|quantity|item|units/.test(t)?"box":"check";
  const color=icon==="alert"?"amber":icon==="calendar"?"violet":icon==="chart"||icon==="wallet"?"blue":"green";
  return <span className={"ds-metric-icon tone-"+color}><Icon name={icon}/></span>;
}
