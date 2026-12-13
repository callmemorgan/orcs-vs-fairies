/** One shared tooltip, including for unavailable actions. No native hover delay. */
export function createTooltip(root:HTMLElement) {
  const tip=document.createElement('aside');tip.id='command-tooltip';tip.className='command-tooltip';tip.role='tooltip';tip.hidden=true;root.append(tip);
  let target:HTMLElement|null=null;
  let lastTarget:HTMLElement|null=null;
  let lastHtml='';
  const hide=()=>{target?.removeAttribute('aria-describedby');target=null;lastTarget=null;lastHtml='';tip.hidden=true;};
  const refresh=(force=false)=>{
    if(!target)return;
    if(!target.isConnected||!target.getClientRects().length){hide();return;}
    const html=target.dataset.tooltip??'';
    if(!force&&target===lastTarget&&html===lastHtml&&!tip.hidden)return;
    lastTarget=target;lastHtml=html;
    tip.innerHTML=html;tip.hidden=false;
    const r=target.getBoundingClientRect();
    const w=tip.offsetWidth,h=tip.offsetHeight;
    tip.style.left=`${Math.max(12,Math.min(innerWidth-w-12,r.left))}px`;
    tip.style.top=`${r.top>h+20?r.top-h-10:Math.min(innerHeight-h-12,r.bottom+10)}px`;
  };
  const show=(event:Event)=>{const next=(event.target as HTMLElement).closest<HTMLElement>('[data-tooltip]');if(!next)return;target=next;target.setAttribute('aria-describedby',tip.id);refresh(true);};
  root.addEventListener('pointerover',show);root.addEventListener('focusin',show);
  root.addEventListener('pointerout',event=>{if(target&&!target.contains(event.relatedTarget as Node))hide();});
  root.addEventListener('focusout',hide);root.addEventListener('pointerdown',hide);
  window.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
  return {refresh:()=>refresh(false),hide};
}
