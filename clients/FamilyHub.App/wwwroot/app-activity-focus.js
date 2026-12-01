const appActivityFocus = {
    registerStatsFocus() {
        window.familyhub.captureStatsFocus = () => {
         const root=document.querySelector('.server-stats');
         if(root)root._statsFocus=root.contains(document.activeElement)?document.activeElement:null;
        };
        window.familyhub.restoreStatsFocus = () => {
         const root=document.querySelector('.server-stats'), previous=root?._statsFocus;
         if(previous&&document.activeElement===document.body){
          const successor=previous.isConnected?previous:document.getElementById(previous.id)||root.querySelector('.stats-chart-point-button')||document.getElementById('server-stats-refresh');
          successor?.focus({preventScroll:true});
         }
         if(root)root._statsFocus=null;
        };
    },

    registerOnlineAndLeaderboard() {
        // Focus inside an Online now row that is about to go moves to the next row, then the previous one, then the heading.
        window.familyhub.captureOnlineFocus = leaving => {
         const root=document.querySelector('.online-now'); if(!root)return;
         const rows=[...root.querySelectorAll('[data-profile-key]')], keys=rows.map(row=>row.dataset.profileKey), here=document.activeElement?.closest('[data-profile-key]');
         root._onlineFocus=here&&root.contains(here)&&leaving.includes(here.dataset.profileKey)?{keys,leaving,from:keys.indexOf(here.dataset.profileKey)}:null;
        };
        window.familyhub.restoreOnlineFocus = () => {
         const root=document.querySelector('.online-now'), saved=root?._onlineFocus;
         if(!saved)return;
         const active=document.activeElement;
         // WebKit can still report a just-removed button as focused: treat a detached element as lost focus.
         if(active===document.body||active===null||!active.isConnected||active.closest('.is-leaving')){
          const alive=key=>!saved.leaving.includes(key)&&root.querySelector(`[data-profile-key="${CSS.escape(key)}"]:not(.is-leaving) .listener-options`);
          const order=[...saved.keys.slice(saved.from+1),...saved.keys.slice(0,saved.from).reverse()];
          const target=order.map(alive).find(Boolean)||document.getElementById('online-now-title');
          target?.focus({preventScroll:true});
          root._onlineFocus=null;
          return;
         }
         // A render before the leaving row is marked: keep the plan until the row actually leaves.
         const row=active.closest('[data-profile-key]');
         if(row&&root.contains(row)&&saved.leaving.includes(row.dataset.profileKey))return;
         root._onlineFocus=null;
        };
        window.familyhub.captureLeaderboard = () => {
         const table=document.querySelector('.stats-leaderboard');if(!table)return;
         table._rowPositions=new Map([...table.querySelectorAll('[data-profile-key]')].map(row=>[row,row.getBoundingClientRect().top]));
         table._rowFocus=table.contains(document.activeElement)?document.activeElement:null;
        };
        window.familyhub.animateLeaderboard = () => {
         const table=document.querySelector('.stats-leaderboard');if(!table?._rowPositions)return;
         const positions=table._rowPositions;
         if(document.activeElement===document.body&&table._rowFocus){const target=table._rowFocus; (target.isConnected?target:document.getElementById('server-stats-refresh'))?.focus({preventScroll:true});}
         table._rowFocus=null;
         const rows=[...table.querySelectorAll('[data-profile-key]')],oldRows=[...positions.keys()];
         if(rows.length===oldRows.length&&rows.every((row,i)=>row===oldRows[i]))return;
         table._rowPositions=null;
         if(matchMedia('(prefers-reduced-motion: reduce)').matches||document.body.dataset.effects==='off')return;
         for(const row of table.querySelectorAll('[data-profile-key]')){
          const before=positions.get(row);row.getAnimations().forEach(a=>a.cancel());
          const delta=before-row.getBoundingClientRect().top;
          if(Number.isFinite(delta)&&Math.abs(delta)>1)row.animate([{transform:`translateY(${delta}px)`},{transform:'translateY(0)'}],{duration:240,easing:'cubic-bezier(.2,.8,.2,1)'});
         }
        };
    },

    registerSectionReveal() {
        // Scrolls to a section that renders after its data loads, such as the leaderboard.
        window.familyhub.revealWhenReady = id => {
         const reveal=()=>{ const target=document.getElementById(id); if(!target)return false; target.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}); return true; };
         if(reveal())return;
         const observer=new MutationObserver(()=>{ if(reveal())observer.disconnect(); });
         observer.observe(document.getElementById('content')||document.body,{childList:true,subtree:true});
         setTimeout(()=>observer.disconnect(),8000);
        };
    },
};
