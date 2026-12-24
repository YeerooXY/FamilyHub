const appPlaylistsLibrary = {
    registerCollectionStorage() {
        window.familyhub.loadPlaylistCollection = key => {
            let saved;
            try { saved = JSON.parse(localStorage.getItem('familyhub:playlist-collection:' + key)); } catch {}
            const ids = value => Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string'))] : [];
            const text = (value, fallback) => typeof value === 'string' ? value : fallback;
            const orders = Object.fromEntries(Object.entries(saved?.orders ?? {}).filter(([, order]) => typeof order === 'string'));
            return {pinned:ids(saved?.pinned), recent:ids(saved?.recent).slice(0, 12), orders,
                sort:text(saved?.sort, 'Recent'), albumSort:text(saved?.albumSort, 'Alphabetical')};
        };
        window.familyhub.savePlaylistCollection = (key, collection) => {
            try { localStorage.setItem('familyhub:playlist-collection:' + key, JSON.stringify(collection)); } catch {}
        };
    },

    registerImageImport() {
        // Playlist covers from the clipboard: shrunk to fit 512 px and sent to .NET as a JPEG data URL.
        window.familyhub.imageToJpeg = async blob => {
            const bitmap = await createImageBitmap(blob);
            const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            return canvas.toDataURL('image/jpeg', .88);
        };
        window.familyhub.clipboardImage = async () => {
            try {
                for (const item of await navigator.clipboard.read()) {
                    const type = item.types.find(t => t.startsWith('image/'));
                    if (type) return await window.familyhub.imageToJpeg(await item.getType(type));
                }
            } catch { }
            return null;
        };
        window.familyhub.clipboardText = async () => {
            try { return await navigator.clipboard.readText(); }
            catch { return null; }
        };
        window.familyhub.bindImagePaste = (id, reference) => {
            const dialog = document.getElementById(id);
            if (!dialog) return;
            dialog._pasteReference = reference;
            if (dialog._pasteBound) return;
            dialog._pasteBound = true;
            // Tab in an empty field with a suggested link fills it in; Shift+Tab still moves back.
            dialog.addEventListener('keydown', event => {
                const field = event.target;
                if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
                if (!(field instanceof HTMLInputElement) || field.value || !field.dataset.suggest) return;
                event.preventDefault();
                field.value = field.dataset.suggest;
                field.dispatchEvent(new Event('input', {bubbles: true}));
            });
            dialog.addEventListener('paste', async event => {
                const file = [...(event.clipboardData?.items || [])].find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
                if (!file) return;
                event.preventDefault();
                try { await dialog._pasteReference?.invokeMethodAsync('PasteImage', await window.familyhub.imageToJpeg(file)); } catch { }
            });
        };
    },

    registerTransitionsAndPaging() {
        // Keep navigation tied to the selected artwork, with a quiet fade for surrounding content.
        let playlistTransition = null, playlistNavigationAnimation;
        const playlistCard = key => [...document.querySelectorAll('[data-playlist-key]')].find(card => card.dataset.playlistKey === key);
        const reducePlaylistMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.familyhub.beginPlaylistTransition = (key, opening) => {
            playlistNavigationAnimation?.cancel();
            playlistTransition = null;
            if (reducePlaylistMotion()) return;
            const source = opening ? playlistCard(key)?.querySelector('.cover') : document.querySelector('.playlist-image-picker,.playlist-hero>.cover');
            const rect = source?.getBoundingClientRect();
            if (rect?.width && rect.height) playlistTransition = {key, opening, left:rect.left, top:rect.top, width:rect.width, height:rect.height, time:performance.now()};
        };
        window.familyhub.finishPlaylistTransition = () => {
            const transition = playlistTransition; playlistTransition = null;
            if (!transition || reducePlaylistMotion() || performance.now() - transition.time > 2000) return;
            const content = document.querySelector(transition.opening ? '.playlist-hero' : '.playlist-grid');
            playlistNavigationAnimation?.cancel();
            playlistNavigationAnimation = content?.animate([{opacity:.65},{opacity:1}], {duration:180,easing:'ease-out'});
        };
        window.familyhub.finishPlaylistNameEdit = async () => {
            const input = document.getElementById('playlist-name-inline');
            if (!input || reducePlaylistMotion()) return;
            input.classList.add('is-finishing');
            await Promise.race([Promise.all(input.getAnimations().map(animation => animation.finished.catch(() => {}))),new Promise(resolve => setTimeout(resolve,240))]);
        };

        let searchPageObserver;
        customElements.define('playlist-page-end', class extends HTMLElement {
            watch(reference) {
                this.observer = new IntersectionObserver(entries => {
                    if (this.isConnected && !this.closest('[data-view-slot][inert]') && entries.some(entry => entry.isIntersecting)) {
                        this.observer.disconnect();
                        reference.invokeMethodAsync('LoadNextPage').catch(() => {});
                    }
                }, {root: this.closest('main'), rootMargin: '0px 0px 240px 0px'});
                this.observer.observe(this);
            }
            disconnectedCallback() { this.observer?.disconnect(); }
        });
        window.familyhub.observePlaylistEnd = (element, reference) => element?.watch(reference);
        window.familyhub.observeSearch = (reference, version) => {
            searchPageObserver?.disconnect();
            const root = document.getElementById('results'), sentinel = document.getElementById('search-more-sentinel');
            if (!reference || !root || !sentinel) return;
            searchPageObserver = new IntersectionObserver(entries => {
                if (!sentinel.closest('[data-view-slot][inert]') && entries.some(entry => entry.isIntersecting)) {
                    searchPageObserver.disconnect();
                    reference.invokeMethodAsync('LoadMoreSearchInBackground', version).catch(() => {});
                }
            }, { root, rootMargin: '160px' });
            searchPageObserver.observe(sentinel);
        };

        // Rows can move or leave the DOM during filtering, sorting and paging.
        let focusedSongControl;
        // Catalogue review restores removed controls to the next action after its render.
        document.addEventListener('focusin',event=>{focusedSongControl=event.target.closest?.('.song-row:not(.catalogue-row)')?event.target:null;});
        new MutationObserver(()=>{
            if(document.activeElement===document.body && focusedSongControl) {
                const target=focusedSongControl.isConnected && focusedSongControl.getClientRects().length ? focusedSongControl
                    : document.getElementById('playlist-song-search-toggle') || (document.body.dataset.view==='search'?document.getElementById('results'):document.getElementById('content'));
                focusedSongControl=null;
                target?.focus({preventScroll:true});
            }
        }).observe(document.getElementById('app'),{childList:true,subtree:true});
    },

    registerArtworkTint() {
        window.familyhub.tintPlaylistHeader = () => {
         const panel=document.querySelector('.playlist-hero');
         if(!panel)return;
         const sample=()=>{
          const img=panel.querySelector('.playlist-identity img');
          if(!img||!img.complete||!img.naturalWidth||panel.dataset.tintSource===img.currentSrc)return;
          try{
           const canvas=document.createElement('canvas');canvas.width=canvas.height=16;
           const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0,16,16);
           const pixels=ctx.getImageData(0,0,16,16).data;let r=0,g=0,b=0,n=0;
           for(let i=0;i<pixels.length;i+=4){if(pixels[i+3]<128)continue;const w=.04+(Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2]))/255;r+=pixels[i]*w;g+=pixels[i+1]*w;b+=pixels[i+2]*w;n+=w;}
           if(n){
            // Like Spotify: the cover's average hue, kept saturated and mid-dark so white text stays readable.
            r/=n*255;g/=n*255;b/=n*255;const max=Math.max(r,g,b),min=Math.min(r,g,b),l=(max+min)/2,d=max-min;
            let h=0,s=d===0?0:d/(1-Math.abs(2*l-1));
            if(d){h=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;h*=60;if(h<0)h+=360;}
            s=s<.02?s:Math.min(.62,Math.max(.34,s));const L=Math.min(.42,Math.max(.3,l)),c=(1-Math.abs(2*L-1))*s,x=c*(1-Math.abs((h/60)%2-1)),m=L-c/2;
            const [R,G,B]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];
            const tint=[R,G,B].map(v=>Math.round((v+m)*255)).join(' ');panel.style.setProperty('--playlist-tint',tint);panel.parentElement?.style.setProperty('--playlist-tint',tint);panel.dataset.tintSource=img.currentSrc;}
          }catch{panel.style.removeProperty('--playlist-tint');}
         };
         if(!panel._tintObserver){panel._tintObserver=new MutationObserver(sample);panel._tintObserver.observe(panel,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});panel.addEventListener('load',sample,true);}
         sample();
        };
    },

    registerStickyHeader() {
        // The collapsed playlist bar shows once the playlist header scrolls out of view.
        window.familyhub.observePlaylistHero = () => {
         const hero=document.querySelector('.playlist-hero'), bar=document.querySelector('.playlist-sticky');
         if(familyhub.heroObserver?.target===hero)return;
         familyhub.heroObserver?.disconnect(); familyhub.heroObserver=null;
         if(!hero||!bar)return;
         const set=visible=>{ bar.classList.toggle('is-visible',visible); bar.inert=!visible; const play=bar.querySelector('button'); if(play)play.tabIndex=visible?0:-1; if(!visible&&bar.contains(document.activeElement))document.getElementById('play-playlist')?.focus({preventScroll:true}); };
         const observer=new IntersectionObserver(([entry])=>set(!entry.isIntersecting&&entry.boundingClientRect.top<0),{root:document.getElementById('content'),rootMargin:'-56px 0px 0px 0px'});
         observer.observe(hero); observer.target=hero; familyhub.heroObserver=observer;
        };
    },

    registerArtworkAndShelves() {
        // Trim paired dark letterbox bands for display; the cached original stays unchanged.
        const coverCropCache = new Map();
        window.familyhub.cropCover = image => {
         if (!image.naturalWidth || !image.parentElement) return;
         const key = image.currentSrc || image.src;
         let crop = coverCropCache.get(key);
         if (crop === undefined) {
          crop = null;
          try {
           const canvas = document.createElement('canvas'), ratio = Math.min(1,160 / Math.max(image.naturalWidth,image.naturalHeight));
           const w = canvas.width = Math.max(1,Math.round(image.naturalWidth*ratio)), h = canvas.height = Math.max(1,Math.round(image.naturalHeight*ratio));
           const context = canvas.getContext('2d',{willReadFrequently:true});
           context.drawImage(image,0,0,w,h);
           const pixels = context.getImageData(0,0,w,h).data;
           const dark = (x,y) => { const i=(y*w+x)*4; return pixels[i+3]>250 && Math.max(pixels[i],pixels[i+1],pixels[i+2])<=28; };
           const darkRow = y => { let count=0; for(let x=0;x<w;x++) if(dark(x,y))count++; return count>=w*.98; };
           let top=0,bottom=h,left=0,right=w;
           while(top<h && darkRow(top))top++;
           while(bottom>top && darkRow(bottom-1))bottom--;
           if(top<2 || h-bottom<2 || Math.abs(top-(h-bottom))>Math.max(3,h*.08) || bottom-top<h*.35) { top=0;bottom=h; }
           const darkColumn = x => { let count=0; for(let y=top;y<bottom;y++) if(dark(x,y))count++; return count>=(bottom-top)*.98; };
           while(left<w && darkColumn(left))left++;
           while(right>left && darkColumn(right-1))right--;
           if(left<2 || w-right<2 || Math.abs(left-(w-right))>Math.max(3,w*.08) || right-left<w*.35) { left=0;right=w; }
           if(top || left || bottom<h || right<w) crop={x:left/w,y:top/h,width:(right-left)/w,height:(bottom-top)/h};
          } catch { /* Cross-origin or undecodable pictures keep their normal cover fit. */ }
          coverCropCache.set(key,crop);
          if(coverCropCache.size>256)coverCropCache.delete(coverCropCache.keys().next().value);
         }
         for(const property of ['width','height','left','top','right','bottom','object-fit'])image.style.removeProperty(property);
         if(!crop)return;
         const frame=image.parentElement, width=frame.clientWidth, height=frame.clientHeight;
         if(!width || !height)return;
         const croppedWidth=image.naturalWidth*crop.width, croppedHeight=image.naturalHeight*crop.height;
         const scale=Math.max(width/croppedWidth,height/croppedHeight);
         Object.assign(image.style,{
          width:`${image.naturalWidth*scale/width*100}%`,height:`${image.naturalHeight*scale/height*100}%`,
          left:`${((width-croppedWidth*scale)/2-image.naturalWidth*crop.x*scale)/width*100}%`,
          top:`${((height-croppedHeight*scale)/2-image.naturalHeight*crop.y*scale)/height*100}%`,
          right:'auto',bottom:'auto',objectFit:'fill'
         });
        };
        document.addEventListener('load',event=>{ if(event.target instanceof HTMLImageElement && event.target.matches('.cover img'))familyhub.cropCover(event.target); },true);
        // Home shelves: round arrow buttons step one view sideways and hide at either end. A focused
        // button that hides hands focus to its counterpart, or to the shelf itself.
        familyhub.updateShelf=id=>{
         const shelf=document.getElementById(id); if(!shelf)return;
         if(!shelf.hasAttribute('tabindex'))shelf.tabIndex=-1;
         const max=shelf.scrollWidth-shelf.clientWidth-1;
         const states=[...document.querySelectorAll(`[data-shelf="${id}"]`)].map(button=>({button,hide:max<=0||(Number(button.dataset.dir)<0?shelf.scrollLeft<=1:shelf.scrollLeft>=max)}));
         const focused=states.find(s=>s.hide&&s.button===document.activeElement);
         if(focused)(states.find(s=>!s.hide)?.button||shelf).focus({preventScroll:true});
         states.forEach(({button,hide})=>button.classList.toggle('is-end',hide));
         shelf.closest('.home-section')?.classList.toggle('has-overflow',max>0);
        };
        familyhub.scrollShelf=(id,dir)=>{
         const shelf=document.getElementById(id); if(!shelf)return;
         const smooth=!matchMedia('(prefers-reduced-motion: reduce)').matches;
         shelf.scrollBy({left:dir*Math.max(200,shelf.clientWidth*.8),behavior:smooth?'smooth':'auto'});
        };
        familyhub.watchShelf=id=>{
         const shelf=document.getElementById(id); if(!shelf)return;
         familyhub.updateShelf(id); if(shelf.dataset.watched)return;
         shelf.dataset.watched='1';
         shelf.addEventListener('scroll',()=>familyhub.updateShelf(id),{passive:true});
         new ResizeObserver(()=>familyhub.updateShelf(id)).observe(shelf);
        };
    },
};
