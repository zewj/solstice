// Styles of the Solstice page. Spotify's own variables come first, so the user's theme applies here too.
// Accent (--essential-bright-accent) means "on", plus the one primary action. Reasons are in DESIGN.md.
export const PAGE_CSS = `
.solp{position:fixed;left:0;right:0;z-index:6;padding:0 8px;background:#000;box-sizing:border-box;container:solp/inline-size;
  color:var(--text-base,#fff);font-family:inherit;font-size:14px;line-height:1.45;text-align:left;-webkit-app-region:no-drag;outline:0;
  visibility:visible;pointer-events:auto;font-weight:400;font-style:normal;letter-spacing:normal;word-spacing:normal;text-transform:none;text-shadow:none;white-space:normal;
  --sub:var(--text-subdued,#b3b3b3);--edge:var(--essential-subdued,#7c7c7c);--on:var(--essential-bright-accent,#1ed760);--raise:var(--background-elevated-highlight,#2a2a2a)}
.solp-plain{--text-base:#fff;--text-subdued:#b3b3b3;--essential-subdued:#7c7c7c;--background-base:#121212;--background-highlight:#1f1f1f;--background-elevated-base:#1f1f1f;--background-elevated-highlight:#2a2a2a;--decorative-subdued:#292929;--text-negative:#f3727f}
.solp *{box-sizing:border-box}
.solp [hidden]{display:none!important}
.solp h2,.solp h3,.solp h4,.solp h5,.solp p,.solp ul,.solp dl,.solp dd{margin:0;padding:0;list-style:none}
.solp button,.solp select,.solp label:has(input),.solp input[type=checkbox],.solp input[type=range]{cursor:pointer}
.solp :disabled,.solp [aria-disabled=true]{cursor:not-allowed;opacity:.6}
.solp-panel{height:100%;display:flex;flex-direction:column;background:var(--background-base,#121212);border-radius:8px;overflow:hidden}
.solp-sub{color:var(--sub);font-size:13px}
.solp-error{color:color-mix(in srgb,var(--text-negative,#f3727f) 75%,var(--text-base,#fff))}

.solp-head{flex:none;display:flex;align-items:center;gap:8px 28px;padding:8px 12px 0 24px;border-bottom:1px solid var(--decorative-subdued,#292929)}
.solp-head h2{font-family:var(--encore-title-font-stack,inherit);font-size:20px;font-weight:700}
.solp-head>.sol-btn{margin-bottom:8px}
.solp-tabs{align-self:end;display:flex;gap:20px;flex:1}
.solp-tabs button{min-height:44px;padding:0 2px;border:0;border-bottom:2px solid transparent;background:none;color:var(--sub);font:inherit;font-weight:700}
.solp-tabs button:hover,.solp-tabs button:active{color:var(--text-base,#fff)}
.solp-tabs button[aria-current]{color:var(--text-base,#fff);border-bottom-color:currentColor}

.solp-body{flex:1;min-height:0;display:flex}
.solp-scroll{overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--edge) transparent}
.solp-left{flex:none;width:min(42%,440px);display:flex;flex-direction:column;border-right:1px solid var(--decorative-subdued,#292929)}
.solp-find{flex:none;display:grid;grid-template-columns:1fr auto;gap:4px 8px;padding:16px 16px 8px 24px}
.solp-find label{font-size:13px;color:var(--sub);display:grid;gap:4px}
.solp-find>p,.solp-count{grid-column:1/-1}
.solp-count{display:flex;align-items:center;justify-content:space-between;gap:12px}
.solp-link{min-height:32px;border:0;background:none;color:var(--text-base,#fff);font:inherit;font-size:13px;text-decoration:underline;text-underline-offset:3px}
.solp-link:hover{text-decoration-thickness:2px}
.solp-link:active{opacity:.7}
.solp-tools{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:16px 16px 4px 24px}
.solp-tools p{flex-basis:100%;font-size:13px}
.solp-tools p:empty,.solp-find p:empty{display:none}
.solp input:not([type=checkbox],[type=range]),.solp select,.solp textarea{width:100%;min-height:40px;padding:8px 12px;border:1px solid var(--edge);border-radius:4px;
  background:var(--background-elevated-base,#1f1f1f);color:var(--text-base,#fff);font:inherit;font-size:14px}
.solp select{width:auto}
.solp input::placeholder,.solp textarea::placeholder{color:var(--sub);opacity:1}
.solp-list{flex:1;min-height:0;padding:0 8px 24px 16px;scroll-padding:52px 0 16px}
.solp-group{position:sticky;top:0;z-index:1;padding:14px 8px 8px;background:var(--background-base,#121212)}
.solp-group div{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.solp-group h3{font-size:14px;font-weight:700}
.solp-day{display:block;height:2px;margin-top:8px;background:linear-gradient(90deg,var(--on) var(--share),var(--decorative-subdued,#292929) 0)}
.solp-row{display:flex;align-items:center;border-radius:4px;border:1px solid transparent}
.solp-row:hover{background:var(--background-highlight,#1f1f1f)}
.solp-row[data-current]{background:var(--background-highlight,#1f1f1f);border-color:var(--edge)}
.solp-pick{flex:1;min-width:0;min-height:52px;padding:6px 8px;border:0;background:none;color:inherit;font:inherit;text-align:left}
.solp-pick:active{opacity:.8}
.solp-pick strong,.solp-pick span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.solp-pick strong{font-weight:600}
.solp-hit{flex:none;display:grid;place-items:center;width:56px;height:44px}
.solp-switch{appearance:none;position:relative;width:38px;height:22px;margin:0;border:1px solid var(--edge);border-radius:11px;background:none}
.solp-switch::after{content:"";position:absolute;top:4px;left:4px;width:12px;height:12px;border-radius:50%;background:var(--sub)}
.solp-switch:hover{border-color:var(--text-base,#fff)}
.solp-switch:checked{background:var(--on);border-color:var(--on)}
.solp-switch:checked::after{left:20px;background:#000}

.solp-detail{flex:1;min-width:0;padding:24px 32px 32px}
.solp-detail>*{max-width:680px}
.solp-title{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:8px}
.solp-title h3{font-family:var(--encore-title-font-stack,inherit);font-size:28px;line-height:1.2;font-weight:700;overflow-wrap:anywhere;outline-offset:4px}
.solp-state{display:flex;align-items:center;font-weight:600}
.solp-desc{font-size:15px;line-height:1.55;user-select:text}
.solp-note{margin-top:12px!important;overflow-wrap:anywhere}
.solp-detail h4{margin-top:32px;margin-bottom:12px;font-size:16px;font-weight:700}
.solp-section+.solp-section{margin-top:24px}
.solp-section h5{font-size:14px;font-weight:700;margin-bottom:4px}
.solp-actions{display:flex;flex-wrap:wrap;gap:8px}
.solp .sol-btn{min-height:40px}
.solp-file{margin-top:32px!important;user-select:text;overflow-wrap:anywhere}
.solp-back{display:none}
.solp-field{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,260px);align-items:center;gap:4px 24px;padding:10px 0;border-bottom:1px solid var(--decorative-subdued,#292929)}
.solp-label label{font-weight:600}
.solp-control{display:flex;align-items:center;justify-content:flex-end;gap:10px}
.solp-control select{max-width:100%}
.solp-control input[type=number],.solp-control input[type=time]{width:120px}
.solp-control input[type=range]{flex:1;min-width:0;height:44px;margin:0;accent-color:var(--text-base,#fff)}
.solp-control output{min-width:48px;text-align:right;font-variant-numeric:tabular-nums}
.solp-status{grid-column:1/-1;font-size:13px}
.solp-status:empty{display:none}
.solp-textarea{grid-template-columns:minmax(0,1fr)}
.solp-custom{margin-top:12px;overflow-wrap:anywhere}

.solp-wide{flex:1;padding:24px}
.solp-wide>*{max-width:760px}
.solp-wide h3{font-size:16px;font-weight:700;margin:28px 0 8px}
.solp-wide h3:first-child{margin-top:0}
.solp-edit{display:flex;flex-direction:column}
.solp-edit>*{max-width:none;flex:none}
.solp-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;margin:12px 0 8px}
.solp-bar .solp-status{overflow-wrap:anywhere}
.solp-insert{display:flex;align-items:center;gap:8px}
.solp-edit>.solp-code{flex:1 0 220px;height:0;border:1px solid var(--edge);border-radius:4px;overflow:hidden}
.solp-code:focus-within{outline:2px solid var(--text-base,#fff);outline-offset:1px}
.solp .solp-code textarea{height:100%;border:0;resize:none;font:13px/1.55 Consolas,'Cascadia Code',monospace;outline:0}
.solp .solp-code .cm-textfield:not([type=checkbox]){width:auto;min-height:32px;padding:4px 8px;margin:2px 6px 2px 0;font-size:13px}
.solp-edit>.solp-error{margin-bottom:8px}
.solp-edit>.solp-sub:last-child{margin-top:8px}
.solp-alert{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px;padding:10px 12px;border:1px solid var(--edge);border-radius:4px}
.solp-alert p{flex:1 1 280px;overflow-wrap:anywhere}
.solp-keys{display:grid;grid-template-columns:max-content 1fr;gap:10px 24px}
.solp-keys dt{font-weight:600}
.solp-keys dd{color:var(--sub);user-select:text;overflow-wrap:anywhere}
.solp-empty{padding:16px 8px;display:grid;gap:12px;justify-items:start}
.solp-reload{flex:none;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 16px 10px 24px;background:var(--raise);font-weight:600}

@container solp (max-width:720px){
  .solp-head{display:grid;grid-template-columns:1fr auto;padding:8px 12px 0 16px}
  .solp-tabs{grid-column:1/-1;grid-row:2}
  .solp-left{width:100%;border-right:0}
  .solp-find,.solp-tools{padding:12px 16px 4px}
  .solp-link{min-height:44px}
  .solp-back{align-self:flex-start}
  .solp-list{padding:0 8px 16px}
  .solp input:not([type=checkbox],[type=range]),.solp select,.solp .sol-btn{min-height:44px}
  .solp-body[data-view=list] .solp-detail,.solp-body[data-view=detail] .solp-left{display:none}
  .solp-detail{padding:12px 16px 24px}
  .solp-back{display:inline-block;margin-bottom:12px}
  .solp-title h3{font-size:24px}
  .solp-wide{padding:16px}
  .solp-reload{padding:8px 12px 8px 16px}
}
@container solp (max-width:560px){
  .solp-field:not(.solp-toggle){grid-template-columns:minmax(0,1fr)}
  .solp-toggle{grid-template-columns:minmax(0,1fr) auto}
  .solp-control{justify-content:flex-start}
  .solp-keys{grid-template-columns:1fr;gap:0}
  .solp-keys dd{margin-bottom:12px}
}
@media (prefers-reduced-motion:no-preference){.solp-switch,.solp-switch::after{transition:left .12s,background-color .12s}}
`;
