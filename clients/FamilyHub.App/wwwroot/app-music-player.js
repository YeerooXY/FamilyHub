const appMusicPlayer = {
    registerSeek() {
        window.familyhub.bindSeekHover = input => {
            const control = input.closest('.seek-control'), row = control.closest('.seek-row');
            const output = control.querySelector('.seek-tooltip'), elapsed = row.querySelector('.seek-elapsed');
            let hoverX, dragPointer, lastValue = input.valueAsNumber, initialValue = lastValue;
            const time = seconds => { seconds = Math.floor(Math.max(0, seconds)); return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'); };
            const preview = () => {
                const max = Number(input.max);
                if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(lastValue)) return;
                const value = Math.max(0, Math.min(max, lastValue));
                const percent = (100 * (value / max)) + '%';
                if (control.style.getPropertyValue('--seek-position') !== percent) control.style.setProperty('--seek-position', percent);
                // Change the text node Blazor rendered; replacing it (textContent) detaches Blazor's node
                // and the time then stops following playback.
                const write = (element, text) => { const node = element.firstChild; if (node && node.nodeType === 3 && !node.nextSibling) { if (node.nodeValue !== text) node.nodeValue = text; } else if (element.textContent !== text) element.textContent = text; };
                write(elapsed, time(value));
                if (dragPointer !== undefined && input.valueAsNumber !== value) input.value = String(value);
            };
            const paint = () => {
                if (input.disabled || (dragPointer === undefined && hoverX === undefined && document.activeElement !== input)) return;
                const rect = input.getBoundingClientRect();
                const max = Number(input.max), value = input.valueAsNumber;
                output.hidden = !Number.isFinite(max) || max <= 0 || !Number.isFinite(value) || rect.width <= 12;
                if (output.hidden) return;
                // Native range values are mapped between the centres of the 12 px thumb at either end.
                const thumbTravel = rect.width - 12;
                const hovering = dragPointer === undefined && hoverX !== undefined;
                const pointer = hovering ? hoverX - rect.left : 6 + thumbTravel * (value / max);
                const fraction = Math.max(0, Math.min(1, (pointer - 6) / thumbTravel));
                const label = time(hovering ? fraction * max : value);
                if (output.textContent !== label) output.textContent = label;
                const half = output.getBoundingClientRect().width / 2;
                output.style.left = Math.max(half, Math.min(rect.width - half, pointer)) + 'px';
            };
            const setHover = event => {
                hoverX = event?.pointerType !== 'touch' && Number.isFinite(event?.clientX) ? event.clientX : undefined;
                control.classList.toggle('is-hovering', hoverX !== undefined);
                paint();
            };
            const endDrag = () => {
                dragPointer = undefined;
                control.classList.remove('is-dragging');
                document.removeEventListener('pointerup', finish, true);
                document.removeEventListener('pointercancel', finish, true);
                paint();
            };
            const cancel = () => {
                if (dragPointer === undefined) return;
                lastValue = initialValue;
                input.value = String(initialValue);
                preview();
                endDrag();
            };
            const finish = event => {
                if (event.pointerId !== dragPointer) return;
                if (event.type === 'pointercancel') cancel();
                else endDrag();
            };
            input.addEventListener('pointerdown', event => {
                if (input.disabled || event.button !== 0 || dragPointer !== undefined) return;
                dragPointer = event.pointerId;
                initialValue = lastValue = input.valueAsNumber;
                control.classList.toggle('is-touch-interaction', event.pointerType === 'touch');
                control.classList.add('is-dragging');
                setHover(event);
                document.addEventListener('pointerup', finish, true);
                document.addEventListener('pointercancel', finish, true);
            });
            input.addEventListener('input', () => {
                if (input.disabled) return;
                lastValue = input.valueAsNumber;
                preview();
                paint();
            });
            input.addEventListener('lostpointercapture', finish);
            input.addEventListener('focus', paint);
            input.addEventListener('blur', () => {
                control.classList.remove('is-touch-interaction');
                endDrag();
            });
            input.addEventListener('keydown', event => {
                control.classList.remove('is-touch-interaction');
                if (event.key === 'Escape') cancel();
            });
            const sync = new MutationObserver(() => {
                if (dragPointer !== undefined) {
                    if (input.disabled) endDrag();
                    else preview();
                }
                paint();
            });
            sync.observe(control, {attributes:true,attributeFilter:['style']});
            sync.observe(input, {attributes:true,attributeFilter:['max','value','disabled']});
            sync.observe(elapsed, {childList:true,characterData:true,subtree:true});
            const resize = new ResizeObserver(paint);
            resize.observe(control);
            input.addEventListener('pointerenter', setHover);
            input.addEventListener('pointermove', setHover);
            input.addEventListener('pointerleave', () => setHover());
            return () => {
                sync.disconnect();
                resize.disconnect();
                endDrag();
            };
        };

        window.familyhub.observeSeekBar = (slider, reference) => {
            const unbind = window.familyhub.bindSeekHover(slider);
            const observer = new IntersectionObserver(([entry]) => reference.invokeMethodAsync('SeekVisibility', entry.isIntersecting));
            observer.observe(slider);
            return {disconnect: () => { observer.disconnect(); unbind(); }};
        };
    },

    registerLyricsAndTransport() {
        // Lyrics follow the song; scrolling by hand pauses following for a few seconds.
        window.familyhub.revealLyric = id => {
         const line=document.getElementById(id), list=line?.closest('.lyrics-view'); if(!line||!list)return;
         if(!list.dataset.bound){ list.dataset.bound='1'; const hold=()=>{ list.dataset.heldUntil=Date.now()+4000; }; list.addEventListener('wheel',hold,{passive:true}); list.addEventListener('touchmove',hold,{passive:true}); }
         if(Date.now()<Number(list.dataset.heldUntil||0))return;
         const top = list.scrollTop + line.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight * .38;
         list.scrollTo({top,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
        };
        // Long titles in Now Playing scroll sideways, pause, then come round again.
        // Measured once per song; the animation runs on the GPU with fixed pixel values.
        window.familyhub.fitTitle = () => {
         // Full-screen Now Playing and lyrics cover the star background; stop drawing it meanwhile.
         const covered=document.hidden||document.body.classList.contains('native-hidden')||!!document.querySelector('.player-bar.is-expanded,.lyrics-view');
         if((document.body.dataset.visualPaused==='true')!==covered){ if(covered)document.body.dataset.visualPaused='true'; else delete document.body.dataset.visualPaused; }
         const remote=document.getElementById('remote-song-title');
         const title=remote?.clientWidth ? remote : document.getElementById('now-title');
         if(title!==familyhub.fittedTitle){
          familyhub.titleResize?.disconnect();
          familyhub.titleAnimations?.forEach(a=>a.cancel());
          if(familyhub.fittedTitle){
           familyhub.fittedTitle.querySelector('.marquee-copy')?.remove();
           familyhub.fittedTitle.classList.remove('is-marquee');
           delete familyhub.fittedTitle.dataset.fitted;
          }
          familyhub.fittedTitle=title;
          if(title){
           familyhub.titleResize??=new ResizeObserver(()=>familyhub.fitTitle());
           familyhub.titleResize.observe(title);
          }
         }
         const text=title?.querySelector('.marquee-text'); if(!text)return;
         const key=[text.textContent,title.clientWidth,document.hidden,document.body.classList.contains('native-hidden'),matchMedia('(prefers-reduced-motion: reduce)').matches].join('|');
         if(title.dataset.fitted===key)return;
         title.dataset.fitted=key;
         familyhub.titleAnimations?.forEach(a=>a.cancel()); familyhub.titleAnimations=[];
         title.querySelector('.marquee-copy')?.remove();
         title.classList.remove('is-marquee');
         title.title=text.textContent;
         if(!title.clientWidth||document.hidden||document.body.classList.contains('native-hidden'))return;
         const overflow=text.scrollWidth>title.clientWidth+2 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
         if(!overflow)return;
         title.classList.add('is-marquee');
         const copy=text.cloneNode(true); copy.classList.add('marquee-copy'); copy.setAttribute('aria-hidden','true'); title.appendChild(copy);
         const distance=text.getBoundingClientRect().width;
         // 2.5 s still, then about 40 px a second until the copy takes the original's place.
         const duration=Math.round(2500+distance/40*1000), hold=2500/duration;
         const frames=[{transform:'translate3d(0,0,0)',offset:0},{transform:'translate3d(0,0,0)',offset:hold},{transform:`translate3d(${-distance}px,0,0)`,offset:1}];
         const timing={duration,iterations:Infinity,easing:'linear'};
         familyhub.titleAnimations=[text.animate(frames,timing),copy.animate(frames,timing)];
        };
        // Mini player: swipe left for the next song, right for the previous one.
        window.familyhub.bindMiniSwipe = () => {
         const area=document.querySelector('.player-bar #show-queue'); if(!area||area.dataset.swipeBound)return; area.dataset.swipeBound='1';
         const bar=area.closest('.player-bar'); let start=null, dx=0, swipedAt=0;
         const reset=()=>{ area.style.transition='transform .2s ease,opacity .2s ease'; area.style.transform=''; area.style.opacity=''; };
         area.addEventListener('click',e=>{ if(Date.now()-swipedAt<350){ e.stopImmediatePropagation(); e.preventDefault(); } },true);
         area.addEventListener('pointerdown',e=>{ if(bar.classList.contains('is-expanded')||!familyhub.isPhone())return; start={x:e.clientX,y:e.clientY}; dx=0; },{passive:true});
         area.addEventListener('pointermove',e=>{ if(!start)return; const x=e.clientX-start.x, y=e.clientY-start.y; if(Math.abs(x)<10||Math.abs(x)<Math.abs(y))return; dx=x; area.style.transition='none'; area.style.transform=`translateX(${dx}px)`; area.style.opacity=String(Math.max(.35,1-Math.abs(dx)/220)); },{passive:true});
         const end=()=>{ if(!start)return; start=null; if(Math.abs(dx)>10)swipedAt=Date.now();
          const buttons=bar.querySelectorAll('.transport-buttons>button'); const target=dx<-64?buttons[3]:dx>64?buttons[1]:null;
          reset(); if(target&&target.getAttribute('aria-disabled')!=='true')target.click(); dx=0; };
         area.addEventListener('pointerup',end); area.addEventListener('pointercancel',end);
        };
    },

    watchTitleMotion() {
        matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',()=>familyhub.fitTitle());
    },

    startRemoteClock() {
        // Time labels on the "Playing on another device" bar: counted here once a second while that device plays, with no
        // component re-render. A fresh position from the server changes data-clock-from and restarts the count.
        (() => {
            const started = new WeakMap();
            const text = seconds => { const t = Math.max(0, Math.floor(seconds)); return t >= 3600 ? `${Math.floor(t / 3600)}:${String(Math.floor(t % 3600 / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
            setInterval(() => {
                if (document.hidden) return;
                for (const node of document.querySelectorAll('[data-clock="at"]')) {
                    const key = node.dataset.clockFrom + '|' + node.dataset.clockRunning;
                    let mark = started.get(node);
                    if (!mark || mark.key !== key) { mark = { key, at: performance.now() }; started.set(node, mark); }
                    const base = Number(node.dataset.clockFrom), duration = Number(node.dataset.clockDuration);
                    const now = Math.min(duration, base + (node.dataset.clockRunning === 'true' ? (performance.now() - mark.at) / 1000 : 0));
                    const label = text(now);
                    if (node.textContent !== label) node.textContent = label;
                }
            }, 1000);
        })();
    },
};
