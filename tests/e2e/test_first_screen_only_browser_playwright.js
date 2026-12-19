'use strict';

const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
const path=require('node:path');

const target=process.env.HASHCOD_FIRST_SCREEN_URL||'http://127.0.0.1:8097/';

// Poll through the isolated automation world without unsafe-eval under CSP.
// The old FAQ / Card / Workspace / Text Card / Documents dialogs are no longer in the «Inicio» menu (it now opens the
// Centro de información, tests/e2e/test_info_center_browser.js); they still answer the same selection event and hash.
async function selectLegacy(page,value){
  await page.evaluate(v=>{history.replaceState(history.state,'',location.pathname+location.search+'#'+v);window.dispatchEvent(new CustomEvent('hashcod:first-screen-branched-menu-select',{detail:{value:v,item:null}}));},value);
}
async function waitFor(page,predicate,arg,options){
  if(arg&&typeof arg==='object'&&'timeout' in arg){options=arg;arg=undefined;}
  const deadline=Date.now()+(options?.timeout||15000);
  while(Date.now()<deadline){if(await page.evaluate(predicate,arg))return;await page.waitForTimeout(50);}
  throw new Error('Timed out waiting for browser state: '+predicate.toString());
}


(async()=>{
  const browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  // Ordinary UI checks run after a legitimate local server-issued period.
  // Dedicated period/security suites test selection, renewal and forged cookies.
  const localUrl=new URL(target);
  if(['127.0.0.1','localhost'].includes(localUrl.hostname)){
    const expiry=Math.floor(Date.now()/1000)+86400;
    const payload={kind:'platform-period-v1',host:localUrl.host,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,proExpiresAt:expiry,token:'first-screen-test-period'};
    const cookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(payload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_platform_period_v1',value:cookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    const consentPayload={kind:'policy-consent-v1',host:localUrl.host,version:'2026.12.03-1',receipt:'0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',acceptedAt:Math.floor(Date.now()/1000)};
    const consentCookie=execFileSync(process.env.PHP_BIN||'php',['-r',"require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));",JSON.stringify(consentPayload)],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8'}).trim();
    await page.context().addCookies([{name:'hashcod_policy_consent_v1',value:consentCookie,url:localUrl.origin,httpOnly:true,sameSite:'Strict'}]);
    await page.route('**/api/platform-period',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:expiry,serverNow:Math.floor(Date.now()/1000)})}));
    await page.route('**/api/hashcod-shared-*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,files:[],state:{},text:'',updatedAt:0})}));
  }
  const componentErrors=[];
  page.on('pageerror',error=>componentErrors.push('pageerror: '+error.message));
  page.on('console',msg=>{
    if(msg.type()==='error'&&/branched|react|hugeicon|referenceerror|typeerror/i.test(msg.text())){
      componentErrors.push('console.error: '+msg.text());
    }
  });

  try{
    let response=await page.goto(target,{waitUntil:'domcontentloaded',timeout:15000});
    assert(response&&response.status()===200,'root must return 200');

    await page.waitForSelector('#d5FirstBranchedMenuStage',{state:'visible',timeout:10000});
    await waitFor(page,()=>document.getElementById('d5FirstBranchedMenuMount')?.dataset.reactMounted==='true',{timeout:15000});
    await page.waitForSelector('.branched-menu',{state:'visible',timeout:5000});
    await waitFor(page,()=>window.HashcodCodeAccess?.mode==='open-entry',{timeout:15000});
    await waitFor(page,()=>document.getElementById('d5CenterEmptyStateMount')?.dataset.reactMounted==='true',{timeout:15000});
    await page.waitForSelector('#d5CenterEmptyStateAction',{state:'visible',timeout:5000});
    await page.mouse.move(700,450);
    const cursorState=await page.evaluate(()=>({
      overlay:Boolean(document.querySelector('#d5AnimateCursorLayer, #d5AnimateCursor, #d5AnimateCursorFollow')),
      rootActive:document.documentElement.classList.contains('hashcod-animate-cursor-active'),
      nativeCursor:getComputedStyle(document.getElementById('d5CenterEmptyStateAction')).cursor
    }));
    assert.equal(cursorState.overlay,false,'custom arrow and book cursor must be absent');
    assert.equal(cursorState.rootActive,false,'native cursor must not be suppressed');
    assert(!/none|url\(/.test(cursorState.nativeCursor),'controls must use the native system cursor');

    const state=await page.evaluate(()=>{
      const stage=document.getElementById('d5FirstBranchedMenuStage');
      // Barra lateral (SideNav.tsx): tarjeta con pestañas, lista con iconos, desplegables, IA y perfil.
      const menu=document.querySelector('.hcs');
      const navItems=Array.from(document.querySelectorAll('#hcs-panel-inicio .hcs-item[data-nav]'));
      const active=document.querySelector('.hcs-item[aria-current="page"]');
      const plainItem=navItems.find(n=>!n.hasAttribute('aria-current'));
      const icon=navItems[0]?.querySelector('.hcs-item__icon svg');
      const stageStyle=getComputedStyle(stage);
      const menuStyle=getComputedStyle(menu);
      const itemStyle=getComputedStyle(plainItem);
      const activeStyle=getComputedStyle(active);
      const iconStyle=getComputedStyle(icon);
      return {
        formerWindow:{
          accessCard:document.querySelector('.entry-access-card')!==null,
          enter:document.getElementById('d5Verify')!==null,
          revenue:document.getElementById('d5EntryStatCard')!==null
        },
        removedCards:{
          tilt:document.getElementById('d5TiltCardDemo')!==null,
          savedChat:document.getElementById('d5SavedChatDemo')!==null,
          tiltText:(document.body.innerText||'').includes('Current price to purchase a slot'),
          savedText:(document.body.innerText||'').includes('Saved Messages')
        },
        stage:{
          width:stage.getBoundingClientRect().width,
          left:stage.getBoundingClientRect().left,
          top:stage.getBoundingClientRect().top,
          background:stageStyle.backgroundColor,
          color:stageStyle.color,
          borderRadius:stageStyle.borderRadius,
          boxShadow:stageStyle.boxShadow
        },
        menu:{
          width:menu.getBoundingClientRect().width,
          height:menu.getBoundingClientRect().height,
          display:menuStyle.display,
          radius:menuStyle.borderRadius,
          background:menuStyle.backgroundColor
        },
        rail:(()=>{const r=getComputedStyle(document.querySelector('.hcs-rail'));const me=getComputedStyle(document.querySelector('.hcs-rail__me'));return {bg:r.backgroundColor,icon:getComputedStyle(document.querySelector('.hcs-rail .hcs-tab')).color,me:me.backgroundColor,meInk:me.color,panel:getComputedStyle(document.querySelector('.hcs')).backgroundColor};})(),
        brand:(()=>{const i=document.querySelector('.hcs-head img.hcs-wordmark');return i?{src:i.getAttribute('src'),loaded:i.complete&&i.naturalWidth>0,height:i.getBoundingClientRect().height}:null;})(),
        tabs:Array.from(document.querySelectorAll('.hcs-rail .hcs-tab')).map(t=>({label:t.getAttribute('aria-label'),selected:t.getAttribute('aria-selected')})),
        railIcons:Array.from(document.querySelectorAll('.hcs-rail svg')).every(s=>s.classList.contains('hcs-svg')&&s.getAttribute('viewBox')==='0 0 24 24'),
        roundCorners:Array.from(document.querySelectorAll('.hcs, .hcs *')).filter(n=>parseFloat(getComputedStyle(n).borderTopLeftRadius)>0).length,
        folds:Array.from(document.querySelectorAll('#hcs-panel-inicio .hcs-fold')).map(f=>({id:f.dataset.fold,expanded:f.querySelector('.hcs-fold__toggle').getAttribute('aria-expanded')})),
        labels:navItems.map(n=>n.querySelector('.hcs-item__label').textContent.trim()),
        visibleLabels:navItems.filter(n=>n.getClientRects().length&&!n.closest('[inert]')).map(n=>n.querySelector('.hcs-item__label').textContent.trim()),
        ais:Array.from(document.querySelectorAll('#hcs-panel-ia .hcs-ai')).map(n=>n.dataset.ai),
        tryAis:Array.from(document.querySelectorAll('#hcs-panel-inicio .hcs-ai')).map(n=>n.dataset.ai),
        aiLogos:Array.from(document.querySelectorAll('.hcs-ai img')).every(i=>i.getAttribute('src').startsWith('/components/ai-orbit/')),
        floatingAiBar:document.querySelectorAll('.hc-ai-orbit').length,
        metric:Boolean(document.querySelector('.hcs-foot .hcs-plan')),
        profile:Boolean(document.querySelector('.hcs-rail .hcs-rail__me')),
        panelTabs:Object.fromEntries(Array.from(document.querySelectorAll('[data-panel]')).filter(n=>n.dataset.panel!=='invite').map(n=>[n.dataset.panel,n.dataset.tab])),
        active:active?.querySelector('.hcs-item__label')?.textContent.trim()||'',
        item:{
          display:itemStyle.display,
          height:itemStyle.height,
          borderTopWidth:itemStyle.borderTopWidth,
          background:itemStyle.backgroundColor,
          fontSize:itemStyle.fontSize,
          color:itemStyle.color
        },
        activeColor:activeStyle.color,
        icon:{
          width:icon?iconStyle.width:'',
          height:icon?iconStyle.height:'',
          color:icon?iconStyle.color:''
        },
        codeAccess:{
          exists:Boolean(document.getElementById('d5CodeAccessMount')),
          component:document.getElementById('d5CodeAccessMount')?.getAttribute('data-hashcod-component')||'',
          required:document.getElementById('d5CodeAccessMount')?.getAttribute('data-required')||'',
          authorized:document.getElementById('d5CodeAccessMount')?.getAttribute('data-authorized')||'',
          mounted:Boolean(window.HashcodCodeAccess?.mounted),
          mode:window.HashcodCodeAccess?.mode||'',
          bound:Boolean(window.HashcodCodeAccess?.bound),
          gateCount:document.querySelectorAll('#d5CodeAccessGate').length
        },
        previewPolicy:{
          exists:Boolean(document.getElementById('d5PreviewPolicyFooter')),
          consent:document.body.dataset.hashcodPolicyConsent||'',
          checkbox:Boolean(document.getElementById('hpc-consent'))
        },
        calendar:{
          exists:Boolean(document.getElementById('d5FirstScreenCalendar')),
          month:document.getElementById('d5CalendarMonthLabel')?.textContent?.trim()||'',
          selected:document.querySelector('.v-calendar__day[data-selected="true"]')?.getAttribute('data-calendar-date')||'',
          expected:(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;})(),
          expectedMonth:new Date().toLocaleDateString('es-DO',{month:'long',year:'numeric'}),
          today:document.querySelector('[data-calendar-date][aria-current="date"]')?.getAttribute('data-calendar-date')||'',
          unavailable:document.querySelectorAll('[data-calendar-date]:disabled').length,
          accent:document.querySelector('.v-calendar')?.getAttribute('data-calendar-accent')||''
        },
        mounted:Boolean(window.HashcodFirstScreenBranchedMenu?.mounted),
        secondEntry:document.getElementById('hashcodEntryHold')!==null,
        toolbook:document.getElementById('hashcodToolbookBlankPage')!==null
      };
    });

    assert.deepEqual(componentErrors,[],'BranchedMenu must mount without component runtime errors');
    assert.deepEqual(state.formerWindow,{accessCard:false,enter:false,revenue:false},'old white access window must be completely gone');
    assert.deepEqual(state.removedCards,{tilt:false,savedChat:false,tiltText:false,savedText:false},'removed price and Saved Messages cards must not exist in the live page');
    assert(Math.abs(state.stage.width-300)<=2,'BranchedMenu host width must be 300px');
    assert(Math.abs(state.stage.left)<=1,'sidebar is flush with the left edge');
    assert(Math.abs(state.stage.top)<=1,'sidebar is flush with the top edge');
    assert.equal(state.stage.background,'rgba(0, 0, 0, 0)','the stage stays transparent; the sidebar card draws itself');
    assert.equal(state.stage.color,'rgb(10, 10, 10)','sidebar ink must be black');
    assert.equal(state.stage.borderRadius,'0px','the stage keeps no window chrome of its own');
    assert.equal(state.stage.boxShadow,'none','the stage keeps no shadow of its own');
    assert.equal(state.menu.display,'flex','sidebar card is a flex column');
    assert(Math.abs(state.menu.width-300)<=2,'sidebar card fills the 300px column');
    assert(state.menu.height>=420,'sidebar card takes the height of the window');
    assert.equal(state.menu.radius,'0px','sidebar card has square corners');
    assert.deepEqual(state.rail,{bg:'rgb(10, 10, 10)',icon:'rgb(255, 255, 255)',me:'rgb(255, 255, 255)',meInk:'rgb(10, 10, 10)',panel:'rgb(255, 255, 255)'},'black rail with white icons, white account button with black ink, white panel');
    assert.equal(state.roundCorners,0,'nothing in the sidebar has rounded corners');
    assert.equal(state.railIcons,true,'rail icons are 24px vector icons from the Solar set');
    assert(state.brand&&state.brand.src.startsWith('/components/side-nav/hashcod-wordmark.svg'),'sidebar header shows the cursive wordmark');
    assert(Math.abs(state.brand.height-38)<=1,'wordmark is 38px tall');
    assert.deepEqual(state.tabs,[{label:'Inicio',selected:'true'},{label:'Agenda',selected:'false'},{label:'Cuenta',selected:'false'},{label:'IA',selected:'false'}],'four views in the rail, Inicio first');
    assert.deepEqual(state.folds,[{id:'center',expanded:'false'},{id:'project',expanded:'true'},{id:'try',expanded:'true'}],'Centro starts folded; Proyecto and Probar open');
    assert.deepEqual(state.labels,['Inicio rápido','Mi cuenta','Estado','Herramientas','Archivos','Comandos','Atajos','Seguridad','Ayuda','Botones','Capas','Documents'],'every destination of the old menu is still in the sidebar');
    assert.deepEqual(state.visibleLabels,['Inicio rápido','Mi cuenta','Estado','Herramientas','Archivos','Botones','Capas','Documents'],'five main sections and the project tree are in view; the rest is in Centro');
    assert.deepEqual(state.ais,['claude','chatgpt','gemini','mistral','deepseek','grok','meta','perplexity','qwen','copilot'],'the ten AIs of the old side bar are listed');
    assert.equal(state.aiLogos,true,'AI rows use the local brand logos');
    assert.deepEqual(state.tryAis,['claude','chatgpt','gemini'],'Probar offers three AIs');
    assert.equal(state.floatingAiBar,0,'the floating AI bar is folded into the sidebar');
    assert.equal(state.metric,true,'plan card with the month spend is pinned at the bottom');
    assert.equal(state.profile,true,'account button sits at the bottom of the rail');
    assert.deepEqual(state.panelTabs,{calendar:'agenda',peak:'agenda',journal:'agenda',activity:'agenda',budget:'cuenta',ussd:'cuenta'},'panels are grouped in Agenda and Cuenta');
    assert.equal(state.active,'Inicio rápido','quick start is the active section');
    assert.equal(state.calendar.exists,true,'calendar must still render');
    assert.equal(state.calendar.month,state.calendar.expectedMonth,'calendar must open on the current local month');
    assert.equal(state.calendar.selected,state.calendar.expected,'calendar must select the current local date');
    assert.equal(state.calendar.today,state.calendar.expected,'today marker must use the real current date');
    assert.equal(state.calendar.unavailable,0,'calendar must not invent unavailable appointments');
    assert.equal(state.calendar.accent,'black','calendar accent must be black');
    assert.equal(state.codeAccess.exists,false,'retired numeric access island must not render');
    assert.equal(state.codeAccess.mounted,true,'ordinary runtime bootstrap must mount');
    assert.equal(state.codeAccess.mode,'open-entry','disabled gate must report open entry');
    assert.equal(state.codeAccess.bound,false,'open entry must not claim a credential binding');
    assert.equal(state.codeAccess.gateCount,0,'retired numeric gate must never appear');
    assert.equal(state.previewPolicy.consent,'1','A valid consent cookie marks the page as accepted');
    assert.equal(state.previewPolicy.exists,false,'Accepted: the consent bar is not rendered at all');
    assert.equal(state.previewPolicy.checkbox,false,'Accepted: no consent checkbox is left on the page');
    assert.equal(state.item.display,'flex','nav row layout changed');
    assert.equal(state.item.height,'38px','nav rows are 38px tall on desktop');
    assert.equal(state.item.borderTopWidth,'0px','browser-default button border must not leak through');
    assert.equal(state.item.background,'rgba(0, 0, 0, 0)','inactive rows stay transparent');
    assert.equal(state.item.fontSize,'14.5px','nav rows use 14.5px labels');
    assert.equal(state.item.color,'rgb(10, 10, 10)','inactive labels must be black');
    assert.equal(state.activeColor,'rgb(10, 10, 10)','active label must be black');
    assert.equal(state.icon.width,'18px','nav icon width must be 18px');
    assert.equal(state.icon.height,'18px','nav icon height must be 18px');
    assert.equal(state.icon.color,'rgb(63, 63, 70)','nav icons use zinc-700');

    const privacyResponse=await page.request.get(new URL('/privacy',target).href);
    assert.equal(privacyResponse.status(),200,'Use and Privacy Policy link target must return 200');
    const privacyHtml=await privacyResponse.text();
    assert(privacyHtml.includes('Documento de Aceptación Contractual, Privacidad y Evidencia de Registro'),'privacy route must render the repository contract');
    assert(privacyHtml.includes('Hashcod Codespace® / Documento contractual'),'privacy route must render the platform legal document header');

    // El calendario vive en la pestaña «Agenda», abierto por defecto
    await page.locator('#hcs-tab-agenda').click();
    await page.waitForSelector('#d5FirstScreenCalendar',{state:'visible',timeout:5000});
    const chosenDate=state.calendar.expected.slice(0,8)+(state.calendar.expected.endsWith('18')?'17':'18');
    await page.locator(`[data-calendar-date="${chosenDate}"]`).click();
    await waitFor(page,()=>document.getElementById('d5CalendarSummary')?.textContent?.includes('Fecha seleccionada'));
    assert.equal(await page.locator(`[data-calendar-date="${chosenDate}"]`).getAttribute('data-selected'),'true','chosen date must become selected');
    const selectedCalendarBackground=await page.locator(`[data-calendar-date="${chosenDate}"] .v-calendar__day-face`).evaluate(node=>getComputedStyle(node).backgroundColor);
    assert.equal(selectedCalendarBackground,'rgb(10, 10, 10)','selected calendar day face must use black rather than pink');

    const [calendarYear,calendarMonth]=state.calendar.expected.split('-').map(Number);
    const previousMonth=new Date(calendarYear,calendarMonth-2,1).toLocaleDateString('es-DO',{month:'long',year:'numeric'});
    await page.locator('#d5CalendarPreviousMonth').click();
    await waitFor(page,label=>document.getElementById('d5CalendarMonthLabel')?.textContent?.trim()===label,previousMonth);
    await page.locator('#d5CalendarToday').click();
    await waitFor(page,label=>document.getElementById('d5CalendarMonthLabel')?.textContent?.trim()===label,state.calendar.expectedMonth);
    assert.equal(await page.locator('.v-calendar__day[data-selected="true"]').getAttribute('data-calendar-date'),state.calendar.expected,'Today must restore the current date');

    await page.locator('#d5CalendarClear').click();
    await waitFor(page,()=>document.getElementById('d5CalendarSummary')?.textContent?.trim()==='Selecciona una fecha.');
    assert.equal(await page.locator('.v-calendar__day[data-selected="true"]').count(),0,'Clear selection must remove the chosen day');
    await page.locator('#hcs-tab-inicio').click();
    assert.equal(state.mounted,true,'React island mount marker missing');
    assert.equal(state.secondEntry,false,'retired second screen must remain absent');
    assert.equal(state.toolbook,false,'retired Toolbook screen must remain absent');

    assert.equal(await page.locator('#d5FaqCard').isVisible(),false,'FAQ card must stay hidden until the menu item is selected');
    assert.equal(await page.locator('#d5FaqModalBackdrop').isVisible(),false,'FAQ backdrop must stay hidden initially');

    assert.equal(await page.locator('#d5ToolDeck').isVisible(),false,'source card deck must not be visible before touching Card');
    assert.equal(await page.locator('#d5ToolDeck').getAttribute('hidden'),'','source card deck must be natively hidden before Card is selected');
    assert.equal(await page.locator('#d5ToolDeck').getAttribute('aria-hidden'),'true','source card deck must stay out of the accessibility tree');
    const visibleSpotlightBefore=await page.locator('h2').evaluateAll(nodes=>nodes.filter(node=>node.textContent.trim()==='Spotlight Code'&&node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden').length);
    assert.equal(visibleSpotlightBefore,0,'Spotlight Code must not be visible before Card is selected');
    const backgroundBefore=await page.locator('#d5ToolDeck').boundingBox();
    assert.equal(backgroundBefore,null,'hidden source deck must have no visible bounding box');

    await selectLegacy(page,'faq');
    assert.equal(new URL(page.url()).hash,'#faq','FAQ selection must navigate to #faq');
    await page.waitForSelector('#d5FaqCard',{state:'visible',timeout:5000});
    await page.waitForSelector('#d5FaqModalBackdrop',{state:'visible',timeout:5000});

    await page.waitForFunction(()=>document.activeElement?.id==='d5FaqClose',null,{timeout:2000}).catch(()=>{});
    const modalState=await page.evaluate(()=>{
      const card=document.getElementById('d5FaqCard');
      const backdrop=document.getElementById('d5FaqModalBackdrop');
      const close=document.getElementById('d5FaqClose');
      const rect=card.getBoundingClientRect();
      const backdropStyle=getComputedStyle(backdrop);
      return {
        bodyOpen:document.body.classList.contains('faq-modal-open'),
        ariaHidden:card.getAttribute('aria-hidden'),
        role:card.getAttribute('role'),
        ariaModal:card.getAttribute('aria-modal'),
        centerX:rect.left+rect.width/2,
        centerY:rect.top+rect.height/2,
        viewportX:innerWidth/2,
        viewportY:innerHeight/2,
        backdropFilter:backdropStyle.backdropFilter||backdropStyle.webkitBackdropFilter||'',
        backdropBackground:backdropStyle.backgroundColor,
        backdropZ:backdropStyle.zIndex,
        cardZ:getComputedStyle(card).zIndex,
        backdropParent:backdrop.parentElement===document.body,
        cardParent:card.parentElement===document.body,
        backdropRect:(()=>{
          const r=backdrop.getBoundingClientRect();
          return {left:r.left,top:r.top,width:r.width,height:r.height};
        })(),
        topLeftElement:document.elementFromPoint(5,5)?.id||'',
        closeFocused:document.activeElement===close
      };
    });
    assert.equal(modalState.bodyOpen,true,'FAQ open state class must be applied');
    assert.equal(modalState.ariaHidden,'false','FAQ dialog must be exposed while open');
    assert.equal(modalState.role,'dialog','FAQ must use dialog semantics');
    assert.equal(modalState.ariaModal,'true','FAQ must be modal');
    assert(Math.abs(modalState.centerX-modalState.viewportX)<=2,'FAQ dialog must be horizontally centered');
    assert(Math.abs(modalState.centerY-modalState.viewportY)<=2,'FAQ dialog must be vertically centered');
    assert(modalState.backdropFilter.includes('blur(24px)'),'FAQ backdrop must strongly blur the page behind it');
    assert.equal(modalState.backdropBackground,'rgba(255, 255, 255, 0.88)','FAQ backdrop must heavily veil background content');
    assert.equal(modalState.backdropZ,'2147483646','FAQ backdrop must be above all page UI');
    assert.equal(modalState.cardZ,'2147483647','FAQ card must be above the full-screen backdrop');
    assert.equal(modalState.backdropParent,true,'FAQ backdrop must be portaled directly under body');
    assert.equal(modalState.cardParent,true,'FAQ card must be portaled directly under body');
    assert(Math.abs(modalState.backdropRect.left)<=1&&Math.abs(modalState.backdropRect.top)<=1,'FAQ backdrop must start at viewport origin');
    assert(Math.abs(modalState.backdropRect.width-modalState.viewportX*2)<=2,'FAQ backdrop must span full viewport width');
    assert(Math.abs(modalState.backdropRect.height-modalState.viewportY*2)<=2,'FAQ backdrop must span full viewport height');
    assert.equal(modalState.topLeftElement,'d5FaqModalBackdrop','FAQ backdrop must physically cover background UI outside the dialog');
    assert.equal(modalState.closeFocused,true,'FAQ close control must receive focus');

    const backgroundAfter=await page.locator('#d5ToolDeck').boundingBox();
    assert.equal(backgroundAfter,null,'source card deck must remain hidden behind FAQ');

    await page.locator('#d5FaqClose').click();
    await page.waitForSelector('#d5FaqCard',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','close button must clear the FAQ hash');

    await selectLegacy(page,'faq');
    await page.waitForSelector('#d5FaqModalBackdrop',{state:'visible',timeout:5000});
    await page.locator('#d5FaqModalBackdrop').click({position:{x:5,y:5}});
    await page.waitForSelector('#d5FaqCard',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','clicking outside the FAQ must close it');

    await selectLegacy(page,'faq');
    await page.waitForSelector('#d5FaqCard',{state:'visible',timeout:5000});
    await page.keyboard.press('Escape');
    await page.waitForSelector('#d5FaqCard',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','Escape must close the FAQ modal');

    assert.equal(await page.locator('#d5CardModalShell').isVisible(),false,'Card modal must stay hidden initially');
    assert.equal(await page.locator('#d5CardModalShell').getAttribute('hidden'),'','Card modal shell must have native hidden before selection');
    assert.equal(await page.locator('#d5CardModalBackdrop').isVisible(),false,'Card backdrop must stay hidden initially');

    assert.equal(await page.locator('#d5ToolDeck').isVisible(),false,'Spotlight cards must still be hidden immediately before Card is selected');
    const originalDeckBefore=await page.locator('#d5ToolDeck').boundingBox();
    assert.equal(originalDeckBefore,null,'source card deck must have no visible layout box');

    await selectLegacy(page,'card');
    assert.equal(new URL(page.url()).hash,'#card','Card selection must navigate to #card');
    await page.waitForSelector('#d5CardModalShell',{state:'visible',timeout:5000});
    await page.waitForSelector('#d5CardModalBackdrop',{state:'visible',timeout:5000});
    await waitFor(page,()=>document.activeElement?.id==='d5CardClose',{timeout:5000});

    const cardModalState=await page.evaluate(()=>{
      const shell=document.getElementById('d5CardModalShell');
      const backdrop=document.getElementById('d5CardModalBackdrop');
      const modalDeck=document.getElementById('d5CardModalDeck');
      const close=document.getElementById('d5CardClose');
      const shellRect=shell.getBoundingClientRect();
      const backdropStyle=getComputedStyle(backdrop);
      const front=modalDeck.querySelector('.card-0');
      return {
        bodyOpen:document.body.classList.contains('card-modal-open'),
        ariaHidden:shell.getAttribute('aria-hidden'),
        hidden:shell.hidden,
        role:shell.getAttribute('role'),
        ariaModal:shell.getAttribute('aria-modal'),
        centerX:shellRect.left+shellRect.width/2,
        centerY:shellRect.top+shellRect.height/2,
        viewportX:innerWidth/2,
        viewportY:innerHeight/2,
        backdropFilter:backdropStyle.backdropFilter||backdropStyle.webkitBackdropFilter||'',
        backdropBackground:backdropStyle.backgroundColor,
        backdropZ:backdropStyle.zIndex,
        shellZ:getComputedStyle(shell).zIndex,
        backdropParent:backdrop.parentElement===document.body,
        shellParent:shell.parentElement===document.body,
        closeFocused:document.activeElement===close,
        cards:Array.from(modalDeck.querySelectorAll('.tool-card')).map(card=>card.querySelector('h2')?.textContent.trim()||''),
        frontTitle:front?.querySelector('h2')?.textContent.trim()||'',
        expanded:modalDeck.classList.contains('expanded')
      };
    });

    assert.equal(cardModalState.bodyOpen,true,'Card modal open state class must be applied');
    assert.equal(cardModalState.ariaHidden,'false','Card dialog must be exposed while open');
    assert.equal(cardModalState.hidden,false,'Card dialog must remove native hidden only after Card is selected');
    assert.equal(cardModalState.role,'dialog','Card modal must use dialog semantics');
    assert.equal(cardModalState.ariaModal,'true','Card modal must be modal');
    assert(Math.abs(cardModalState.centerX-cardModalState.viewportX)<=2,'Card modal must be horizontally centered');
    assert(Math.abs(cardModalState.centerY-cardModalState.viewportY)<=2,'Card modal must be vertically centered');
    assert(cardModalState.backdropFilter.includes('blur(24px)'),'Card backdrop must strongly blur the page behind it');
    assert.equal(cardModalState.backdropBackground,'rgba(255, 255, 255, 0.88)','Card backdrop must veil background content');
    assert.equal(cardModalState.backdropZ,'2147483646','Card backdrop must be above page UI');
    assert.equal(cardModalState.shellZ,'2147483647','Card modal must be above its backdrop');
    assert.equal(cardModalState.backdropParent,true,'Card backdrop must be portaled directly under body');
    assert.equal(cardModalState.shellParent,true,'Card modal must be portaled directly under body');
    assert.equal(cardModalState.closeFocused,true,'Card close control must receive focus');
    assert.deepEqual(cardModalState.cards,['Spotlight Code','Pit Barriers','Single bed base','Tokenized certification'],'Card modal must clone the complete tool deck');
    assert.equal(cardModalState.frontTitle,'Spotlight Code','Spotlight Code must remain the front card after Card is selected');
    assert.equal(await page.locator('#d5CardModalShell').isVisible(),true,'Card modal must be the only visible card presentation after selection');
    const visibleSpotlightAfter=await page.locator('h2').evaluateAll(nodes=>nodes.filter(node=>node.textContent.trim()==='Spotlight Code'&&node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden').length);
    assert.equal(visibleSpotlightAfter,1,'Spotlight Code must become visible only inside the Card modal');
    assert.equal(cardModalState.expanded,false,'Card modal must open stacked');

    const originalDeckAfter=await page.locator('#d5ToolDeck').boundingBox();
    assert.equal(originalDeckAfter,null,'source card deck must remain hidden while the Card modal is open');

    await page.locator('#d5CardModalDeck').click({position:{x:480,y:340}});
    await waitFor(page,()=>document.getElementById('d5CardModalDeck')?.classList.contains('expanded'));
    assert.equal(await page.locator('#d5CardModalDeck').getAttribute('aria-expanded'),'true','modal card deck must keep expand/collapse functionality');

    await page.locator('#d5CardClose').click();
    await page.waitForSelector('#d5CardModalShell',{state:'hidden',timeout:5000});
    assert.equal(await page.locator('#d5CardModalShell').getAttribute('hidden'),'','Card close button must restore native hidden');
    assert.equal(new URL(page.url()).hash,'','Card close button must clear the hash');

    await selectLegacy(page,'card');
    await page.waitForSelector('#d5CardModalBackdrop',{state:'visible',timeout:5000});
    await page.locator('#d5CardModalBackdrop').click({position:{x:5,y:5}});
    await page.waitForSelector('#d5CardModalShell',{state:'hidden',timeout:5000});
    assert.equal(await page.locator('#d5CardModalShell').getAttribute('hidden'),'','outside click must restore native hidden');
    assert.equal(new URL(page.url()).hash,'','clicking outside Card must close it');

    await selectLegacy(page,'card');
    await page.waitForSelector('#d5CardModalShell',{state:'visible',timeout:5000});
    await page.keyboard.press('Escape');
    await page.waitForSelector('#d5CardModalShell',{state:'hidden',timeout:5000});
    assert.equal(await page.locator('#d5CardModalShell').getAttribute('hidden'),'','Escape must restore native hidden');
    assert.equal(new URL(page.url()).hash,'','Escape must close Card modal');

    assert.equal(await page.locator('#d5TextEditorCard').isVisible(),false,'Workspace editor must stay hidden before Workspace is selected');
    assert.equal(await page.locator('#d5TextEditorCard').getAttribute('hidden'),'','Workspace editor must be natively hidden initially');
    assert.equal(await page.locator('#d5WorkspaceModalBackdrop').isVisible(),false,'Workspace backdrop must stay hidden initially');

    await selectLegacy(page,'workspace');
    assert.equal(new URL(page.url()).hash,'#workspace','Workspace selection must navigate to #workspace');
    await page.waitForSelector('#d5TextEditorCard',{state:'visible',timeout:5000});
    await page.waitForSelector('#d5WorkspaceModalBackdrop',{state:'visible',timeout:5000});

    // The dialog moves focus to its close control on the next animation frame.
    await page.waitForFunction(()=>document.activeElement?.id==='d5WorkspaceClose',null,{timeout:2000}).catch(()=>{});
    const workspaceState=await page.evaluate(()=>{
      const editor=document.getElementById('d5TextEditorCard');
      const backdrop=document.getElementById('d5WorkspaceModalBackdrop');
      const close=document.getElementById('d5WorkspaceClose');
      const rect=editor.getBoundingClientRect();
      const backdropStyle=getComputedStyle(backdrop);
      return {
        bodyOpen:document.body.classList.contains('workspace-modal-open'),
        hidden:editor.hidden,
        ariaHidden:editor.getAttribute('aria-hidden'),
        role:editor.getAttribute('role'),
        ariaModal:editor.getAttribute('aria-modal'),
        centerX:rect.left+rect.width/2,
        centerY:rect.top+rect.height/2,
        viewportX:innerWidth/2,
        viewportY:innerHeight/2,
        width:rect.width,
        backdropFilter:backdropStyle.backdropFilter||backdropStyle.webkitBackdropFilter||'',
        backdropBackground:backdropStyle.backgroundColor,
        backdropParent:backdrop.parentElement===document.body,
        editorParent:editor.parentElement===document.body,
        closeFocused:document.activeElement===close,
        title:editor.querySelector('.liquid-editor-heading h3')?.textContent.trim()||'',
        promptStudio:Boolean(document.getElementById('d5TextEditorPromptStudio')),
        controls:Array.from(editor.querySelectorAll('.liquid-editor-toolbar button')).map(n=>n.textContent.trim()).filter(Boolean),
        firstScreenPointer:getComputedStyle(document.getElementById('d5FirstBranchedMenuStage')).pointerEvents
      };
    });
    assert.equal(workspaceState.bodyOpen,true,'Workspace modal state class must be applied');
    assert.equal(workspaceState.hidden,false,'Workspace must remove native hidden only after selection');
    assert.equal(workspaceState.ariaHidden,'false','Workspace dialog must be exposed while open');
    assert.equal(workspaceState.role,'dialog','Workspace must expose dialog semantics');
    assert.equal(workspaceState.ariaModal,'true','Workspace must be modal');
    assert(Math.abs(workspaceState.centerX-workspaceState.viewportX)<=2,'Workspace must be horizontally centered');
    assert(Math.abs(workspaceState.centerY-workspaceState.viewportY)<=2,'Workspace must be vertically centered');
    assert(workspaceState.width<=470.5,'Workspace width must stay adapted to the reference editor size');
    assert(workspaceState.backdropFilter.includes('blur(28px)'),'Workspace backdrop must strongly blur the page');
    assert.equal(workspaceState.backdropBackground,'rgba(255, 255, 255, 0.94)','Workspace backdrop must strongly veil background content');
    assert.equal(workspaceState.backdropParent,true,'Workspace backdrop must be portaled directly under body');
    assert.equal(workspaceState.editorParent,true,'Workspace editor must be portaled directly under body');
    assert.equal(workspaceState.closeFocused,true,'Workspace close control must receive focus');
    assert.equal(workspaceState.title,'Workspace draft','Workspace must reuse the real editor from the reference image');
    assert.equal(workspaceState.promptStudio,true,'Workspace must preserve Skill Studio integration');
    assert(workspaceState.controls.includes('Open'),'Workspace must preserve Open control');
    assert(workspaceState.controls.includes('NFKC'),'Workspace must preserve NFKC control');
    assert(workspaceState.controls.includes('Clean'),'Workspace must preserve Clean control');
    assert(workspaceState.controls.includes('TXT'),'Workspace must preserve TXT control');
    assert.equal(workspaceState.firstScreenPointer,'none','underlying first-screen content must not remain interactive while Workspace is open');

    await page.locator('#d5TextEditorInput').fill('Workspace modal test');
    assert.equal(await page.locator('#d5TextEditorInput').inputValue(),'Workspace modal test','Workspace must keep the real editable text area functional');

    await page.locator('#d5WorkspaceClose').click();
    await page.waitForSelector('#d5TextEditorCard',{state:'hidden',timeout:5000});
    assert.equal(await page.locator('#d5TextEditorCard').getAttribute('hidden'),'','Workspace close must restore native hidden');
    assert.equal(new URL(page.url()).hash,'','Workspace close must clear the hash');

    await selectLegacy(page,'workspace');
    await page.waitForSelector('#d5TextEditorCard',{state:'visible',timeout:5000});
    assert.equal(await page.locator('#d5TextEditorInput').inputValue(),'Workspace modal test','Workspace content must survive close/reopen in the same session');
    await page.locator('#d5WorkspaceModalBackdrop').click({position:{x:5,y:5}});
    await page.waitForSelector('#d5TextEditorCard',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','clicking outside Workspace must close it');

    await selectLegacy(page,'workspace');
    await page.waitForSelector('#d5TextEditorCard',{state:'visible',timeout:5000});
    await page.keyboard.press('Escape');
    await page.waitForSelector('#d5TextEditorCard',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','Escape must close Workspace');

    assert.equal(await page.locator('#d5BeamCardDemo').isVisible(),false,'Text Card cards must stay hidden before Text Card is selected');
    assert.equal(await page.locator('#d5BeamCardDemo').getAttribute('hidden'),'','Text Card source must be natively hidden initially');
    assert.equal(await page.locator('#d5TextCardBackdrop').isVisible(),false,'Text Card backdrop must stay hidden initially');

    await selectLegacy(page,'text-card');
    assert.equal(new URL(page.url()).hash,'#text-card','Text Card selection must navigate to #text-card');
    await page.waitForSelector('#d5BeamCardDemo',{state:'visible',timeout:5000});
    await page.waitForSelector('#d5TextCardBackdrop',{state:'visible',timeout:5000});
    await waitFor(page,()=>document.activeElement===document.getElementById('d5TextCardClose'),{timeout:5000});

    const textCardState=await page.evaluate(()=>{
      const demo=document.getElementById('d5BeamCardDemo');
      const backdrop=document.getElementById('d5TextCardBackdrop');
      const close=document.getElementById('d5TextCardClose');
      const rect=demo.getBoundingClientRect();
      const style=getComputedStyle(backdrop);
      return {
        open:document.body.classList.contains('text-card-modal-open'),
        hidden:demo.hidden,
        ariaHidden:demo.getAttribute('aria-hidden'),
        centerX:rect.left+rect.width/2,
        centerY:rect.top+rect.height/2,
        viewportX:innerWidth/2,
        viewportY:innerHeight/2,
        blur:style.backdropFilter||style.webkitBackdropFilter||'',
        backdropBackground:style.backgroundColor,
        closeFocused:document.activeElement===close,
        cards:Array.from(demo.querySelectorAll('.beam-card-title')).map(n=>n.textContent.trim())
      };
    });
    assert.equal(textCardState.open,true,'Text Card modal state class must be applied');
    assert.equal(textCardState.hidden,false,'Text Card must remove native hidden after selection');
    assert.equal(textCardState.ariaHidden,'false','Text Card must be exposed while open');
    assert(Math.abs(textCardState.centerX-textCardState.viewportX)<=2,'Text Card must be horizontally centered');
    assert(Math.abs(textCardState.centerY-textCardState.viewportY)<=2,'Text Card must be vertically centered');
    assert(textCardState.blur.includes('blur(28px)'),'Text Card must strongly blur the page behind it');
    assert.equal(textCardState.backdropBackground,'rgba(255, 255, 255, 0.94)','Text Card backdrop must strongly veil the page');
    assert.equal(textCardState.closeFocused,true,'Text Card close control must receive focus');
    assert.deepEqual(textCardState.cards,[
      'Toolbook a medida',
      'Desarrollo por objetivos',
      'Solicitudes de desarrollo',
      'Códigos de validación únicos',
      'Entorno modular',
      'Todo en un espacio'
    ],'Text Card must show exactly the six existing text cards');

    await page.locator('#d5TextCardClose').click();
    await page.waitForSelector('#d5BeamCardDemo',{state:'hidden',timeout:5000});
    assert.equal(await page.locator('#d5BeamCardDemo').getAttribute('hidden'),'','Text Card close must restore native hidden');
    assert.equal(new URL(page.url()).hash,'','Text Card close must clear the hash');

    await selectLegacy(page,'text-card');
    await page.waitForSelector('#d5TextCardBackdrop',{state:'visible',timeout:5000});
    await page.locator('#d5TextCardBackdrop').click({position:{x:5,y:5}});
    await page.waitForSelector('#d5BeamCardDemo',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','clicking outside Text Card must close it');

    await selectLegacy(page,'text-card');
    await page.waitForSelector('#d5BeamCardDemo',{state:'visible',timeout:5000});
    await page.keyboard.press('Escape');
    await page.waitForSelector('#d5BeamCardDemo',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','Escape must close Text Card');

    assert.equal(await page.locator('#d5DocumentsHubShell').isVisible(),false,'Documents hub must stay hidden until selected');
    assert.equal(await page.locator('#d5DocumentsHubBackdrop').isVisible(),false,'Documents blur backdrop must stay hidden initially');
    assert.equal(await page.locator('#d5NumberTickerDemo').isVisible(),false,'NumberTicker must not be visible before Documents is selected');
    assert.equal(await page.locator('#d5ScratchCardDemo').isVisible(),false,'ScratchCard must not be visible before Documents is selected');
    const visibleCredentialsBefore=await page.locator('.nav-list-card').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length>0).length);
    assert.equal(visibleCredentialsBefore,0,'Documents navigation cards must not be visible before Documents is selected');

    await selectLegacy(page,'documents');
    assert.equal(new URL(page.url()).hash,'#documents','Documents selection must navigate to #documents');
    await page.waitForSelector('#d5DocumentsHubShell',{state:'visible',timeout:5000});
    await page.waitForSelector('#d5DocumentsHubBackdrop',{state:'visible',timeout:5000});

    // The hub moves focus to its close control on the next animation frame.
    await page.waitForFunction(()=>document.activeElement?.id==='d5DocumentsHubClose',null,{timeout:2000}).catch(()=>{});
    const documentsState=await page.evaluate(()=>{
      const shell=document.getElementById('d5DocumentsHubShell');
      const backdrop=document.getElementById('d5DocumentsHubBackdrop');
      const content=document.getElementById('d5DocumentsHubContent');
      const close=document.getElementById('d5DocumentsHubClose');
      const rect=shell.getBoundingClientRect();
      const style=getComputedStyle(backdrop);
      return {
        open:document.body.classList.contains('documents-hub-open'),
        ariaHidden:shell.getAttribute('aria-hidden'),
        centerX:rect.left+rect.width/2,
        centerY:rect.top+rect.height/2,
        viewportX:innerWidth/2,
        viewportY:innerHeight/2,
        blur:style.backdropFilter||style.webkitBackdropFilter||'',
        closeFocused:document.activeElement===close,
        navCards:content.querySelectorAll('.nav-list-card').length,
        ticker:Boolean(content.querySelector('#d5NumberTickerDemo')),
        scratch:Boolean(content.querySelector('#d5ScratchCardDemo')),
        sourceGridStillInDemo:Boolean(document.querySelector('#d5NavListDemo .nav-list-grid'))
      };
    });
    assert.equal(documentsState.open,true,'Documents hub open state must be applied');
    assert.equal(documentsState.ariaHidden,'false','Documents hub must be exposed while open');
    assert(Math.abs(documentsState.centerX-documentsState.viewportX)<=2,'Documents hub must be horizontally centered');
    assert(Math.abs(documentsState.centerY-documentsState.viewportY)<=2,'Documents hub must be vertically centered');
    assert(documentsState.blur.includes('blur(24px)'),'Documents hub must blur the page behind it');
    assert.equal(documentsState.closeFocused,true,'Documents close control must receive focus');
    assert.equal(documentsState.navCards,2,'Documents hub must show the two navigation cards from the reference image');
    assert.equal(documentsState.ticker,true,'Documents hub must show the real NumberTicker');
    assert.equal(documentsState.scratch,true,'Documents hub must show the real ScratchCard');
    assert.equal(documentsState.sourceGridStillInDemo,false,'Documents navigation cards must be moved out of the background while open');

    const tickerBefore=await page.locator('#d5NumberTicker').getAttribute('aria-label');
    await page.locator('#d5TickerIncrease').click();
    await page.waitForTimeout(50);
    const tickerAfter=await page.locator('#d5NumberTicker').getAttribute('aria-label');
    assert.notEqual(tickerAfter,tickerBefore,'NumberTicker must remain functional inside Documents');

    await page.locator('#d5DocumentsHubClose').click();
    await page.waitForSelector('#d5DocumentsHubShell',{state:'hidden',timeout:5000});
    assert.equal(new URL(page.url()).hash,'','Documents close must clear the hash');
    assert.equal(await page.locator('#d5NumberTickerDemo').isVisible(),false,'NumberTicker must hide again after Documents closes');
    assert.equal(await page.locator('#d5ScratchCardDemo').isVisible(),false,'ScratchCard must hide again after Documents closes');

    await page.locator('[data-fold="center"] .hcs-fold__toggle').click();
    await waitFor(page,()=>document.querySelector('[data-fold="center"] .hcs-fold__toggle')?.getAttribute('aria-expanded')==='true');
    await page.locator('.hcs-item[data-nav="overlays"]').click();
    assert.equal(new URL(page.url()).hash,'#overlays','onNavigate(value) must update the selected destination');

    const selected=await page.locator('.hcs-item[aria-current="page"] .hcs-item__label').textContent();
    assert.equal(selected.trim(),'Capas','selected item must become active');

    // Desplegables y pestaña recordados al recargar; búsqueda y menú «+» funcionales.
    await page.locator('#hcs-tab-agenda').click();
    await page.reload({waitUntil:'domcontentloaded'});
    await waitFor(page,()=>document.querySelector('#hcs-tab-agenda')?.getAttribute('aria-selected')==='true',{timeout:15000});
    assert.equal(await page.locator('[data-fold="center"] .hcs-fold__toggle').getAttribute('aria-expanded'),'true','open dropdowns are remembered');
    await page.locator('#hcs-tab-agenda').press('ArrowDown');
    assert.equal(await page.locator('#hcs-tab-cuenta').getAttribute('aria-selected'),'true','arrow keys move between tabs');
    await page.locator('.hcs-rail [aria-label="Buscar en la barra"]').click();
    await page.locator('.hcs-search input').fill('horas');
    assert.deepEqual(await page.locator('.hcs-results [data-result]').evaluateAll(n=>n.map(x=>x.dataset.result)),['peak'],'search finds panels in other tabs');
    await page.locator('.hcs-search input').press('Enter');
    await waitFor(page,()=>document.querySelector('#hcs-tab-agenda')?.getAttribute('aria-selected')==='true'&&document.querySelector('[data-fold="peak"] .hcs-fold__toggle')?.getAttribute('aria-expanded')==='true');
    await page.getByRole('button',{name:'Crear'}).click();
    assert.deepEqual((await page.locator('.hcs-menu [role="menuitem"]').allTextContents()).slice(0,4),['Nuevo comando','Nuevo documento','Subir a Files','Chat con una IA'],'the + menu lists what can be created');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.hcs-menu').count(),0,'Escape closes the + menu');
    await page.locator('#hcs-tab-inicio').click();

    response=await page.goto(target+'?hashcod_enter=1',{waitUntil:'domcontentloaded',timeout:15000});
    assert(response&&response.status()===200,'legacy query must still return first screen');
    await waitFor(page,()=>document.getElementById('d5FirstBranchedMenuMount')?.dataset.reactMounted==='true',{timeout:15000});
    assert.equal(await page.locator('.hcs').count(),1,'legacy query must still show exactly one sidebar');
    assert.equal(await page.locator('.entry-access-card').count(),0,'legacy query must not restore old window');
    await waitFor(page,()=>document.getElementById('d5CenterEmptyStateMount')?.dataset.reactMounted==='true',{timeout:15000});

    const centerPosition=await page.evaluate(()=>{
      const stage=document.getElementById('d5CenterEmptyStateStage');
      const rect=stage.getBoundingClientRect();
      const svg=stage.querySelector('.center-empty-state-glyph svg');
      return {
        centerX:rect.left+(rect.width/2),
        viewportCenterX:window.innerWidth/2,
        headingCount:stage.querySelectorAll('.center-empty-state-root > h3').length,
        paragraphCount:stage.querySelectorAll('.center-empty-state-root > p').length,
        launcherIconCount:stage.querySelectorAll('.center-empty-state-root > .center-empty-state-icon svg').length,
        iconViewBox:svg?.getAttribute('viewBox')||'',
        iconWidth:svg?getComputedStyle(svg).width:'',
        button:document.getElementById('d5CenterEmptyStateAction')?.textContent?.trim()||'',
        expandingGroupCount:stage.querySelectorAll('[data-hashcod-expanding-group="true"]').length,
        expandingItemCount:stage.querySelectorAll('[data-ebg-item]').length,
        actionRight:document.getElementById('d5CenterEmptyStateAction')?.getBoundingClientRect().right||0,
        expandingLeft:stage.querySelector('[data-hashcod-expanding-group="true"]')?.getBoundingClientRect().left||0,
        expandingRight:stage.querySelector('[data-hashcod-expanding-group="true"]')?.getBoundingClientRect().right||0,
        vaultTriggerCount:stage.querySelectorAll('#d5FileVaultTrigger').length,
        vaultLeft:document.getElementById('d5FileVaultTrigger')?.getBoundingClientRect().left||0,
        javaLauncherExists:Boolean(document.getElementById('d5JavaHatchAction'))
      };
    });
    assert(Math.abs(centerPosition.centerX-(centerPosition.viewportCenterX+80))<=3,'center EmptyState must stay centered in the canvas to the right of the fixed sidebar, clear of the keyboard-mouse widget');
    assert.equal(centerPosition.headingCount,0,'center layout must not render a title');
    assert.equal(centerPosition.paragraphCount,0,'center layout must not render a subtitle');
    assert.equal(centerPosition.launcherIconCount,1,'there must be only one Hatch launcher icon');
    assert.equal(centerPosition.iconViewBox,'0 0 48 48','retained launcher icon must preserve its supplied viewBox');
    assert.equal(centerPosition.iconWidth,'30px','launcher icon must keep the adapted 30px size');
    assert.equal(centerPosition.button,'Notas','the center action is Notas (Hashcod Command opens from the side menu event)');
    assert.equal(centerPosition.expandingGroupCount,1,'there must be exactly one ExpandingButtonGroup beside Open Hatch');
    assert.equal(centerPosition.expandingItemCount,3,'ExpandingButtonGroup exposes Tokenización, Ubicación (Aleph) and the skill editor (request review moved to the admin dashboard)');
    assert(centerPosition.expandingLeft>centerPosition.actionRight,'ExpandingButtonGroup must remain to the right of Open Hatch');
    assert.equal(centerPosition.vaultTriggerCount,1,'there must be exactly one FileVault trigger');
    assert(centerPosition.vaultLeft>=centerPosition.expandingRight,'FileVault must remain to the right of ExpandingButtonGroup');
    assert.equal(centerPosition.javaLauncherExists,false,'Java must not create a second Hatch launcher');

    await page.locator('#d5FileVaultTrigger').click();
    await page.waitForSelector('#d5FileVault',{state:'visible',timeout:5000});
    await page.waitForSelector('#d5FileVaultDropzone',{state:'visible',timeout:5000});
    assert.equal(await page.locator('#d5FileVaultInput[type="file"][multiple]').count(),1,'FileVault must expose one real multiple file input');
    await page.locator('#d5FileVaultClose').click();
    await page.waitForSelector('#d5FileVault',{state:'detached',timeout:5000});

    assert.equal(await page.evaluate(()=>!window.dispatchEvent(new CustomEvent('hashcod:open-command',{cancelable:true}))),true,'entry.jsx must handle hashcod:open-command');
    await page.waitForSelector('#d5HatchCodeEditor',{state:'visible',timeout:5000});
    await page.waitForSelector('#d5HatchBackdrop',{state:'visible',timeout:5000});
    // Hashcod Command opens with the console and the file cards; the code blocks show with «Mostrar bloques».
    assert(await page.evaluate(()=>document.activeElement?.closest?.('.hcc-command-row')!==null),'Hatch must start with the cursor in the Hashcod Command line');
    await page.getByRole('button',{name:'Mostrar bloques',exact:true}).click();
    await page.getByRole('combobox',{name:'Escribe un comando de Hashcod'}).focus();
    await waitFor(page,()=>{
      const editor=document.getElementById('d5HatchCodeEditor');
      if(!editor)return false;
      const rect=editor.getBoundingClientRect();
      return Math.abs((rect.left+rect.width/2)-(innerWidth/2))<=2
        && Math.abs((rect.top+rect.height/2)-(innerHeight/2))<=2;
    },{timeout:5000});
    await waitFor(page,()=>{
      const editor=document.getElementById('d5HatchCodeEditor');
      if(!editor)return false;
      return Math.abs(editor.getBoundingClientRect().width-editor.offsetWidth)<=0.5;
    },{timeout:5000});

    // Hatch focuses its React code area once the panes have mounted (58 since the extra language blocks).
    await page.waitForFunction(()=>document.activeElement?.id==='d5HatchCodeInput'||document.activeElement?.closest?.('.hcc-command-row'),null,{timeout:3000}).catch(()=>{});
    const hatchState=await page.evaluate(()=>{
      const editor=document.getElementById('d5HatchCodeEditor');
      const backdrop=document.getElementById('d5HatchBackdrop');
      const tsxInput=document.getElementById('d5HatchCodeInput');
      const javaInput=document.getElementById('d5JavaHatchCodeInput');
      const javascriptInput=document.getElementById('d5JavaScriptHatchCodeInput');
      const cssInput=document.getElementById('d5CssHatchCodeInput');
      const htmlInput=document.getElementById('d5HtmlHatchCodeInput');
      const pythonInput=document.getElementById('d5PythonHatchCodeInput');
      const grid=document.getElementById('d5HatchCodeGrid');
      const rect=editor.getBoundingClientRect();
      const gridRect=grid.getBoundingClientRect();
      const backdropStyle=getComputedStyle(backdrop);
      const gridStyle=getComputedStyle(grid);
      const panes=Array.from(editor.querySelectorAll('.hatch-code-pane')).map((pane)=>({
        key:pane.getAttribute('data-code-pane')||'',
        file:pane.querySelector('.hatch-code-file span')?.textContent?.trim()||'',
        left:pane.getBoundingClientRect().left,
        right:pane.getBoundingClientRect().right,
        top:pane.getBoundingClientRect().top,
        bottom:pane.getBoundingClientRect().bottom
      }));
      return {
        bodyOpen:document.body.classList.contains('hashcod-hatch-open'),
        role:editor.getAttribute('role'),
        ariaModal:editor.getAttribute('aria-modal'),
        centerX:rect.left+(rect.width/2),
        centerY:rect.top+(rect.height/2),
        viewportX:innerWidth/2,
        viewportY:innerHeight/2,
        width:rect.width,
        height:rect.height,
        blur:backdropStyle.backdropFilter||backdropStyle.webkitBackdropFilter||'',
        gridClientHeight:grid.clientHeight,
        gridScrollHeight:grid.scrollHeight,
        gridOverflowY:gridStyle.overflowY,
        gridRight:gridRect.right,
        editorRight:rect.right,
        panes,
        tsxValue:tsxInput?.value||'',
        javaValue:javaInput?.value||'',
        javascriptValue:javascriptInput?.value||'',
        cssValue:cssInput?.value||'',
        htmlValue:htmlInput?.value||'',
        pythonValue:pythonInput?.value||'',
        tsxFocused:document.activeElement===tsxInput||document.activeElement?.closest?.('.hcc-command-row')!==null,   // React area, or the Hashcod Command line (autoFocus) at the top of Hatch
        javaIconViewBox:editor.querySelector('.hatch-code-java-icon')?.getAttribute('viewBox')||'',
        javascriptIconViewBox:editor.querySelector('.hatch-code-javascript-icon')?.getAttribute('viewBox')||'',
        javascriptIconYellow:editor.querySelector('.hatch-code-javascript-icon path[fill="#f7df1e"]')?.getAttribute('d')||'',
        cssIconViewBox:editor.querySelector('.hatch-code-css-icon')?.getAttribute('viewBox')||'',
        cssGradientCount:editor.querySelectorAll('.hatch-code-css-icon linearGradient').length,
        cssBlueShield:editor.querySelector('.hatch-code-css-icon path[fill="#2062af"]')?.getAttribute('d')||'',
        htmlIconViewBox:editor.querySelector('.hatch-code-html-icon')?.getAttribute('viewBox')||'',
        htmlPolygonCount:editor.querySelectorAll('.hatch-code-html-icon polygon').length,
        htmlOuterPolygon:editor.querySelector('.hatch-code-html-icon polygon[fill="#e7a42b"]')?.getAttribute('points')||'',
        pythonIconViewBox:editor.querySelector('.hatch-code-python-icon')?.getAttribute('viewBox')||'',
        pythonBluePath:editor.querySelector('.hatch-code-python-icon path[fill="#0277BD"]')?.getAttribute('d')||'',
        pythonYellowPath:editor.querySelector('.hatch-code-python-icon path[fill="#FFC107"]')?.getAttribute('d')||'',
        copyReact:Boolean(document.getElementById('d5HatchCopy')),
        copyJava:Boolean(document.getElementById('d5JavaHatchCopy')),
        copyJavaScript:Boolean(document.getElementById('d5JavaScriptHatchCopy')),
        copyCss:Boolean(document.getElementById('d5CssHatchCopy')),
        cssHtmlLink:Boolean(document.getElementById('d5CssHtmlLink')),
        cssHtmlLinkPressed:document.getElementById('d5CssHtmlLink')?.getAttribute('aria-pressed')||'',
        cssHtmlLinkViewBox:document.querySelector('#d5CssHtmlLink svg')?.getAttribute('viewBox')||'',
        cssHtmlLinkPath:document.querySelector('#d5CssHtmlLink path')?.getAttribute('d')||'',
        cssHtmlLinkRight:document.getElementById('d5CssHtmlLink')?.getBoundingClientRect().right||0,
        cssCopyLeft:document.getElementById('d5CssHatchCopy')?.getBoundingClientRect().left||0,
        copyHtml:Boolean(document.getElementById('d5HtmlHatchCopy')),
        copyPython:Boolean(document.getElementById('d5PythonHatchCopy')),
        pythonRun:Boolean(document.getElementById('d5PythonRun')),
        pythonRunPressed:document.getElementById('d5PythonRun')?.getAttribute('aria-pressed')||'',
        pythonRunViewBox:document.querySelector('#d5PythonRun svg')?.getAttribute('viewBox')||'',
        pythonRunPath:document.querySelector('#d5PythonRun path')?.getAttribute('d')||'',
        pythonRunRight:document.getElementById('d5PythonRun')?.getBoundingClientRect().right||0,
        pythonCopyLeft:document.getElementById('d5PythonHatchCopy')?.getBoundingClientRect().left||0,
        htmlPreview:Boolean(document.getElementById('d5HtmlHatchPreview')),
        htmlPreviewPressed:document.getElementById('d5HtmlHatchPreview')?.getAttribute('aria-pressed')||'',
        htmlPreviewIconViewBox:document.querySelector('#d5HtmlHatchPreview svg')?.getAttribute('viewBox')||'',
        htmlPreviewIconPath:document.querySelector('#d5HtmlHatchPreview path')?.getAttribute('d')||'',
        htmlCopyRight:document.getElementById('d5HtmlHatchCopy')?.getBoundingClientRect().right||0,
        htmlPreviewLeft:document.getElementById('d5HtmlHatchPreview')?.getBoundingClientRect().left||0,
        close:Boolean(document.getElementById('d5HatchClose'))
      };
    });

    assert.equal(hatchState.bodyOpen,true,'Open Hatch must mark its modal state');
    assert.equal(hatchState.role,'dialog','shared Hatch must expose dialog semantics');
    assert.equal(hatchState.ariaModal,'true','shared Hatch must be modal');
    assert(Math.abs(hatchState.centerX-hatchState.viewportX)<=2,'shared Hatch must be horizontally centered');
    assert(Math.abs(hatchState.centerY-hatchState.viewportY)<=2,'shared Hatch must be vertically centered');
    assert(Math.abs(hatchState.width-864)<=2,'shared Hatch must contain both 420px-class editors');
    assert(Math.abs(hatchState.height-Math.min(744,(hatchState.viewportY*2)-112))<=2,'shared Hatch viewport must remain centered and responsive');
    assert.equal(hatchState.gridOverflowY,'auto','Hatch must expose a vertical scrollbar');
    assert(hatchState.gridScrollHeight>hatchState.gridClientHeight,'Hatch content must scroll instead of shrinking blocks');
    assert(Math.abs(hatchState.gridRight-hatchState.editorRight)<=3,'Hatch scrollbar must sit on the right edge');
    assert(hatchState.blur.includes('blur(24px)'),'Hatch must blur the platform behind it');
    assert.equal(hatchState.panes.length,58,'shared Hatch must contain React, JavaScript, CSS, Java, HTML, Python and the extra language tablets (twenty more since 3 Nov)');
    for(const pane of hatchState.panes){
      assert(Math.abs((pane.bottom-pane.top)-372)<=2,`${pane.key} pane must keep the same 372px height`);
    }
    const reactPane=hatchState.panes.find(p=>p.key==='tsx');
    const javascriptPane=hatchState.panes.find(p=>p.key==='javascript');
    const cssPane=hatchState.panes.find(p=>p.key==='css');
    const javaPane=hatchState.panes.find(p=>p.key==='java');
    const htmlPane=hatchState.panes.find(p=>p.key==='html');
    const pythonPane=hatchState.panes.find(p=>p.key==='python');
    assert.equal(reactPane.file,'my-component.tsx','React editor must stay top-left');
    assert.equal(javascriptPane.file,'script.js','JavaScript editor must stay below React');
    assert.equal(cssPane.file,'styles.css','CSS editor must be below JavaScript');
    assert.equal(javaPane.file,'Main.java','Java editor must stay top-right');
    assert.equal(htmlPane.file,'index.html','HTML editor must stay below Java');
    assert.equal(pythonPane.file,'main.py','Python editor must be below HTML');
    assert(Math.abs(javascriptPane.left-reactPane.left)<=2,'JavaScript must align under React');
    assert(javascriptPane.top>=reactPane.bottom-2,'JavaScript must be positioned below React');
    assert(Math.abs(cssPane.left-javascriptPane.left)<=2,'CSS must align under JavaScript');
    assert(cssPane.top>=javascriptPane.bottom-2,'CSS must be positioned below JavaScript without shrinking');
    assert(javaPane.left>=reactPane.right-2,'Java pane must be positioned to the right of React');
    assert(Math.abs(htmlPane.left-javaPane.left)<=2,'HTML must align under Java');
    assert(htmlPane.top>=javaPane.bottom-2,'HTML must be positioned below Java');
    assert(Math.abs(pythonPane.left-htmlPane.left)<=2,'Python must align under HTML');
    assert(pythonPane.top>=htmlPane.bottom-2,'Python must be positioned below HTML without shrinking');
    assert.equal(hatchState.javaIconViewBox,'0 0 50 50','Java pane must use the supplied Java SVG');
    assert.equal(hatchState.javascriptIconViewBox,'0 0 48 48','JavaScript pane must preserve the supplied 48x48 SVG');
    assert.equal(hatchState.javascriptIconYellow,'M6,42V6h36v36H6z','JavaScript pane must use the supplied yellow JS icon');
    assert.equal(hatchState.cssIconViewBox,'0 0 256 256','CSS pane must preserve the supplied 256x256 SVG');
    assert.equal(hatchState.cssGradientCount,4,'CSS pane must preserve all four supplied gradients');
    assert(hatchState.cssBlueShield.startsWith('M20.667,21.666'),'CSS pane must use the supplied blue shield path');
    assert.equal(hatchState.htmlIconViewBox,'0 0 48 48','HTML pane must preserve the supplied 48x48 SVG');
    assert.equal(hatchState.htmlPolygonCount,6,'HTML pane must preserve all six supplied polygons');
    assert.equal(hatchState.htmlOuterPolygon,'8,5 42,5 38,39 25,43 11,39','HTML pane must use the supplied shield polygon');
    assert.equal(hatchState.pythonIconViewBox,'0 0 48 48','Python pane must preserve the supplied 48x48 SVG');
    assert(hatchState.pythonBluePath.startsWith('M24.047,5c-1.555,0.005'),'Python pane must use the supplied blue path');
    assert(hatchState.pythonYellowPath.startsWith('M23.078,43c1.555-0.005'),'Python pane must use the supplied yellow path');
    assert.equal(hatchState.copyReact,true,'React pane must keep its copy button');
    assert.equal(hatchState.copyJavaScript,true,'JavaScript pane must have its own copy button');
    assert.equal(hatchState.copyCss,true,'CSS pane must have its own copy button');
    assert.equal(hatchState.cssHtmlLink,true,'CSS pane must have a CSS to HTML link button');
    assert.equal(hatchState.cssHtmlLinkPressed,'false','CSS to HTML link must start disconnected');
    assert.equal(hatchState.cssHtmlLinkViewBox,'0 0 24 24','CSS to HTML link button must preserve the supplied 24x24 SVG');
    assert(hatchState.cssHtmlLinkPath.startsWith('M 19 3 C 17.35499 3 16 4.3549904 16 6'),'CSS to HTML link button must use the supplied SVG path');
    assert(hatchState.cssHtmlLinkRight<=hatchState.cssCopyLeft+2,'CSS to HTML link button must sit to the left of Copy');
    assert.equal(hatchState.copyJava,true,'Java pane must have its own copy button');
    assert.equal(hatchState.copyHtml,true,'HTML pane must have its own copy button');
    assert.equal(hatchState.copyPython,true,'Python pane must have its own copy button');
    assert.equal(hatchState.pythonRun,true,'Python pane must have a run button');
    assert.equal(hatchState.pythonRunPressed,'false','Python run button must start in editor mode');
    assert.equal(hatchState.pythonRunViewBox,'0 0 30 30','Python run button must preserve the supplied 30x30 SVG');
    assert(hatchState.pythonRunPath.startsWith('M 5 4 C 3.895 4 3 4.895 3 6'),'Python run button must use the supplied SVG path');
    assert(hatchState.pythonRunRight<=hatchState.pythonCopyLeft+2,'Python run button must sit to the left of Copy');
    assert.equal(hatchState.htmlPreview,true,'HTML pane must have a preview button beside Copy');
    assert.equal(hatchState.htmlPreviewPressed,'false','HTML preview must start in code mode');
    assert.equal(hatchState.htmlPreviewIconViewBox,'0 0 24 24','HTML preview button must preserve the supplied 24x24 SVG');
    assert(hatchState.htmlPreviewIconPath.startsWith('M 6 2 C 4.897 2 4 2.897 4 4'),'HTML preview button must use the supplied SVG path');
    assert(hatchState.htmlPreviewLeft>=hatchState.htmlCopyRight-2,'HTML preview button must sit beside the Copy control');
    assert.equal(hatchState.close,true,'shared Hatch must have one close button');
    assert.equal(hatchState.tsxFocused,true,'Hatch must start with the cursor in a code area (React or the Hashcod Command line)');
    assert(hatchState.tsxValue.includes("type MyComponentProps"),'React pane must keep the supplied TSX example');
    assert(hatchState.javaValue.includes('public class Main'),'Java pane must start with Java source');
    assert(hatchState.javascriptValue.includes("language: 'JavaScript'"),'JavaScript pane must start with JavaScript source');
    assert(hatchState.cssValue.includes(':root {'),'CSS pane must start with CSS source');
    assert(hatchState.htmlValue.includes('<!doctype html>'),'HTML pane must start with HTML source');
    assert(hatchState.pythonValue.includes('def main():'),'Python pane must start with Python source');

    const scrollState=await page.evaluate(()=>{
      const grid=document.getElementById('d5HatchCodeGrid');
      grid.scrollTop=grid.scrollHeight;
      return {scrollTop:grid.scrollTop,max:grid.scrollHeight-grid.clientHeight};
    });
    assert(scrollState.scrollTop>0,'Hatch side scrollbar must move vertically');
    assert(Math.abs(scrollState.scrollTop-scrollState.max)<=2,'Hatch must scroll far enough to reveal the last row');
    await page.locator('#d5HatchCodeGrid').evaluate(node=>{node.scrollTop=0;});

    const editedTsx=hatchState.tsxValue+'\n// hatch editable';
    const editedJavaScript=hatchState.javascriptValue+'\n// javascript hatch editable';
    const editedCss=hatchState.cssValue+'\nh1 { color: rgb(12, 34, 56); background: rgb(240, 241, 242); }\n/* css hatch editable */';
    const editedJava=hatchState.javaValue+'\n// java hatch editable';
    const editedHtml=hatchState.htmlValue+'\n<!-- html hatch editable -->';
    const editedPython=hatchState.pythonValue+'\n# python hatch editable';
    await page.locator('#d5HatchCodeInput').fill(editedTsx);
    await page.locator('#d5JavaScriptHatchCodeInput').fill(editedJavaScript);
    await page.locator('#d5CssHatchCodeInput').fill(editedCss);
    await page.locator('#d5JavaHatchCodeInput').fill(editedJava);
    await page.locator('#d5HtmlHatchCodeInput').fill(editedHtml);
    await page.locator('#d5PythonHatchCodeInput').fill(editedPython);

    assert.equal(await page.evaluate(()=>localStorage.getItem('hashcod:hatch-code:v1')?.endsWith('// hatch editable')),true,'React edits must persist');
    assert.equal(await page.evaluate(()=>localStorage.getItem('hashcod:hatch-javascript-code:v1')?.endsWith('// javascript hatch editable')),true,'JavaScript edits must persist independently');
    assert.equal(await page.evaluate(()=>localStorage.getItem('hashcod:hatch-css-code:v1')?.endsWith('/* css hatch editable */')),true,'CSS edits must persist independently');
    assert.equal(await page.evaluate(()=>localStorage.getItem('hashcod:hatch-java-code:v1')?.endsWith('// java hatch editable')),true,'Java edits must persist independently');
    assert.equal(await page.evaluate(()=>localStorage.getItem('hashcod:hatch-html-code:v1')?.endsWith('<!-- html hatch editable -->')),true,'HTML edits must persist independently');
    assert.equal(await page.evaluate(()=>localStorage.getItem('hashcod:hatch-python-code:v1')?.endsWith('# python hatch editable')),true,'Python edits must persist independently');

    await page.evaluate(()=>{
      window.__hashcodNativeWorker=window.Worker;
      window.Worker=class FakePythonWorker {
        constructor(){
          this.onmessage=null;
          this.onerror=null;
        }
        postMessage(){
          setTimeout(()=>{
            this.onmessage?.({data:{type:'stdout',text:'Hello from Hashcod Hatch'}});
            this.onmessage?.({data:{type:'done'}});
          },10);
        }
        terminate(){}
      };
    });

    await page.locator('#d5PythonRun').click();
    await page.waitForSelector('#d5PythonTerminal',{state:'visible',timeout:5000});
    await waitFor(page,()=>document.getElementById('d5PythonTerminalOutput')?.textContent?.includes('Hello from Hashcod Hatch'));
    assert.equal(await page.locator('#d5PythonRun').getAttribute('aria-pressed'),'true','Python run button must switch the pane to terminal mode');
    assert.equal(await page.locator('#d5PythonHatchCodeInput').count(),0,'Python textarea must be replaced by the terminal while running');
    const pythonTerminalText=await page.locator('#d5PythonTerminalOutput').textContent();
    assert(pythonTerminalText.includes('$ python main.py'),'Python terminal must show the executed file command');
    assert(pythonTerminalText.includes('Hello from Hashcod Hatch'),'Python terminal must show stdout from the runner');

    await page.locator('#d5PythonTerminalBack').click();
    await page.waitForSelector('#d5PythonHatchCodeInput',{state:'visible',timeout:5000});
    assert.equal((await page.locator('#d5PythonHatchCodeInput').inputValue()).endsWith('# python hatch editable'),true,'Python code must remain intact after terminal execution');
    assert.equal(await page.locator('#d5PythonRun').getAttribute('aria-pressed'),'false','returning to code must leave terminal mode');

    await page.evaluate(()=>{
      if(window.__hashcodNativeWorker){
        window.Worker=window.__hashcodNativeWorker;
        delete window.__hashcodNativeWorker;
      }
    });

    await page.locator('#d5CssHtmlLink').click();
    assert.equal(await page.locator('#d5CssHtmlLink').getAttribute('aria-pressed'),'true','CSS to HTML link button must connect styles');
    assert.equal(await page.evaluate(()=>localStorage.getItem('hashcod:hatch-css-html-linked:v1')), 'true','CSS to HTML link state must persist');

    await page.locator('#d5HtmlHatchPreview').click();
    await page.waitForSelector('#d5HtmlHatchPreviewFrame',{state:'visible',timeout:5000});
    assert.equal(await page.locator('#d5HtmlHatchPreview').getAttribute('aria-pressed'),'true','HTML preview button must enter preview mode');
    assert.equal(await page.locator('#d5HtmlHatchCodeInput').count(),0,'HTML textarea must be replaced by the page preview while previewing');
    assert.equal(await page.frameLocator('#d5HtmlHatchPreviewFrame').locator('h1').textContent(),'Hello from Hashcod Hatch','HTML preview must render the current index.html page');
    assert.equal(await page.frameLocator('#d5HtmlHatchPreviewFrame').locator('style[data-hashcod-hatch-css]').count(),1,'HTML preview must inject linked CSS');
    const linkedCssStyle=await page.frameLocator('#d5HtmlHatchPreviewFrame').locator('h1').evaluate(node=>{
      const style=getComputedStyle(node);
      return {color:style.color,background:style.backgroundColor};
    });
    assert.equal(linkedCssStyle.color,'rgb(12, 34, 56)','HTML preview must apply CSS editor color');
    assert.equal(linkedCssStyle.background,'rgb(240, 241, 242)','HTML preview must apply CSS editor background');

    await page.locator('#d5HtmlHatchPreview').click();
    await page.waitForSelector('#d5HtmlHatchCodeInput',{state:'visible',timeout:5000});
    assert.equal(await page.locator('#d5HtmlHatchPreviewFrame').count(),0,'HTML preview frame must close when toggled back to code');
    assert.equal((await page.locator('#d5HtmlHatchCodeInput').inputValue()).endsWith('<!-- html hatch editable -->'),true,'HTML code must remain intact after previewing');

    await page.keyboard.press('Escape');
    await page.waitForSelector('#d5HatchCodeEditor',{state:'detached',timeout:5000});
    assert.equal(await page.evaluate(()=>document.body.classList.contains('hashcod-hatch-open')),false,'Escape must clear Hatch modal state');

    assert.equal(await page.evaluate(()=>!window.dispatchEvent(new CustomEvent('hashcod:open-command',{cancelable:true}))),true,'entry.jsx must handle hashcod:open-command');
    await page.waitForSelector('#d5HatchCodeEditor',{state:'visible',timeout:5000});
    assert.equal((await page.locator('#d5HatchCodeInput').inputValue()).endsWith('// hatch editable'),true,'React code must survive close and reopen');
    assert.equal((await page.locator('#d5JavaScriptHatchCodeInput').inputValue()).endsWith('// javascript hatch editable'),true,'JavaScript code must survive close and reopen in the same Hatch');
    assert.equal((await page.locator('#d5CssHatchCodeInput').inputValue()).endsWith('/* css hatch editable */'),true,'CSS code must survive close and reopen in the same Hatch');
    assert.equal(await page.locator('#d5CssHtmlLink').getAttribute('aria-pressed'),'true','CSS to HTML connection must survive close and reopen');
    assert.equal((await page.locator('#d5JavaHatchCodeInput').inputValue()).endsWith('// java hatch editable'),true,'Java code must survive close and reopen in the same Hatch');
    assert.equal((await page.locator('#d5HtmlHatchCodeInput').inputValue()).endsWith('<!-- html hatch editable -->'),true,'HTML code must survive close and reopen in the same Hatch');
    assert.equal((await page.locator('#d5PythonHatchCodeInput').inputValue()).endsWith('# python hatch editable'),true,'Python code must survive close and reopen in the same Hatch');
    await page.locator('#d5HatchClose').click();
    await page.waitForSelector('#d5HatchCodeEditor',{state:'detached',timeout:5000});

    assert.equal(await page.evaluate(()=>document.body.classList.contains('workspace-modal-open')),false,'Hatch must not set the Workspace modal state');
    assert.equal(await page.locator('#d5TextEditorCard').isVisible(),false,'Hatch must not open Workspace');

    console.log('✓ Python runs in an in-pane terminal while Hatch panes keep equal height, scrolling and CSS-linked preview');
  }finally{
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exit(1);});
