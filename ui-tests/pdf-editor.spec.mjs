import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
const outcome=readFileSync(new URL('../assets/officekit-outcome.js',import.meta.url),'utf8');
const script=outcome+'\n'+readFileSync(new URL('../assets/officekit-pdf-editor.js',import.meta.url),'utf8');
const css=readFileSync(new URL('../assets/officekit-pdf-editor.css',import.meta.url),'utf8');
const tokens=readFileSync(new URL('../design/officekit-tokens.css',import.meta.url),'utf8');
const appCss=readFileSync(new URL('../dist-ui/assets/officekit.css',import.meta.url),'utf8');

// Mounts the editor on its own with a fake API. `objects` and `pages` shape the document; calls are recorded.
async function mountEditor(page,{pages=1,objects=[],open=true,styles=tokens+css,mainClass=''}={}){
  await page.setContent(`<main id="editor" class="${mainClass}"></main>`);await page.addStyleTag({content:styles});await page.addScriptTag({content:script});
  await page.evaluate(({pages,objects,open})=>{
    window.calls=[];window.failRevision=false;let revision=0;
    const doc={id:'document',revision:0,page_count:pages,pages:Array.from({length:pages},(_,i)=>({page:i+1,width:400,height:600,rotation:0,crop_box:[0,0,400,600]})),permissions:{can_edit:true,can_sign:true}};
    const editor=window.OfficeKitPdfEditor.mount(document.querySelector('#editor'),{apiFetch:async(path,init)=>{
      const body=typeof init.body==='string'?JSON.parse(init.body):null;window.calls.push({path,body});
      if(path==='/api/pdf-documents')return new Response(JSON.stringify(doc),{status:201});
      if(path.includes('/previews/'))return new Response(new Uint8Array(),{headers:{'Content-Type':'image/png'}});
      if(path.includes('/objects?'))return new Response(JSON.stringify({objects}));
      if(path.endsWith('/revisions')){if(window.failRevision)return new Response(JSON.stringify({detail:'Document changed'}),{status:409});return new Response(JSON.stringify({revision:body.restore_revision===0?++revision+100:++revision}),{status:201});}
      if(path==='/api/pdf-signing-providers')return new Response('{"detail":"Incorrect certificate password"}',{status:422});
      return new Response('{}');
    }});
    if(open)editor.openFile(new File(['%PDF-1.7'],'example.pdf',{type:'application/pdf'}));
  },{pages,objects,open});
  if(open)await expect(page.getByRole('status')).toContainText('PDF ready');
}
// Counted buttons (.btn) visible on screen; toggles, page rows and text links are not counted.
const countedButtons=page=>page.locator('.ok-pdf-editor .btn:visible').evaluateAll(buttons=>buttons.map(b=>b.getAttribute('aria-label')||b.textContent.trim()));
const lastRevisionBody=page=>page.evaluate(()=>window.calls.filter(c=>c.path.endsWith('/revisions')).at(-1).body);

test('no PDF open: Choose PDF… sits in the drop zone and the bottom bar has no action',async({page})=>{
  await mountEditor(page,{open:false});
  await expect(page.locator('.ok-pdf-empty').getByRole('button',{name:'Choose PDF…'})).toBeVisible();
  await expect(page.locator('.ok-pdf-dock').getByRole('button')).toHaveCount(0);
  await expect(page.locator('.ok-pdf-toolbar')).toBeHidden();
  expect(await countedButtons(page)).toEqual(['Choose PDF…']);
});

test('dropping a PDF on the editor opens it',async({page})=>{
  await mountEditor(page,{open:false});
  await page.evaluate(()=>{const data=new DataTransfer();data.items.add(new File(['%PDF-1.7'],'dropped.pdf',{type:'application/pdf'}));const target=document.querySelector('.ok-pdf-empty');for(const type of ['dragover','drop'])target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:data}));});
  await expect(page.getByRole('status')).toContainText('PDF ready');
  await expect(page.locator('.ok-pdf-name')).toHaveText('dropped.pdf');
});

test('text placement, undo and a stale revision keep the document consistent',async({page})=>{
  await mountEditor(page);
  await page.getByRole('button',{name:'Text',exact:true}).click();
  await page.getByLabel('Text',{exact:true}).fill('Approved note');
  await page.getByText('Place by coordinates').click();
  await page.getByRole('button',{name:'Place on page'}).click();
  await expect.poll(()=>page.evaluate(()=>document.querySelector('#editor').pdfEditor.state.revision)).toBe(1);
  expect((await lastRevisionBody(page)).operations[0]).toMatchObject({kind:'annotation',annotation_type:'text',page:1,text:'Approved note',rect:[36,36,196,76]});
  await expect(page.getByRole('button',{name:'Select',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>document.querySelector('#editor').pdfEditor.state.revision)).toBe(102);
  expect(await lastRevisionBody(page)).toEqual({base_revision:1,restore_revision:0});
  await page.evaluate(()=>{window.failRevision=true;});
  await page.getByRole('button',{name:'Text',exact:true}).click();await page.getByText('Place by coordinates').click();await page.getByRole('button',{name:'Place on page'}).click();
  await expect(page.getByRole('alert')).toContainText('Document changed');
  expect(await page.evaluate(()=>document.querySelector('#editor').pdfEditor.state.revision)).toBe(102);
});

test('every mode shows at most three counted buttons and exactly one primary action',async({page})=>{
  const image={id:'img',kind:'image',page:1,x:40,y:40,width:100,height:80,editable:true};
  await mountEditor(page,{objects:[image]});
  const primary=page.locator('.ok-pdf-dock .ok-pdf-primary:visible');
  const check=async label=>{expect((await countedButtons(page)).length).toBeLessThanOrEqual(3);await expect(primary).toHaveCount(1);await expect(primary).toHaveText(label);};
  await check('Download PDF');
  for(const tool of ['Pen','Highlight','Text','Shapes','Eraser','Pan']){await page.getByRole('button',{name:tool,exact:true}).click();await check('Download PDF');}
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  await expect(page.getByRole('group',{name:'Edit tools'})).toBeVisible();await expect(page.getByRole('group',{name:'Annotate tools'})).toBeHidden();
  for(const tool of ['Edit text','Edit images','Add text','Add image']){await page.getByRole('button',{name:tool,exact:true}).click();await check('Download PDF');}
  await page.getByRole('button',{name:'Recognise scanned text',exact:true}).click();await check('Recognise this page');
  await page.getByRole('button',{name:'Sign',exact:true}).click();
  await expect(page.getByRole('button',{name:'Signature appearance',exact:true})).toHaveAttribute('aria-pressed','true');await check('Download PDF');
  await page.getByRole('button',{name:'Sign with certificate',exact:true}).click();await check('Read certificates');
  await expect(page.getByRole('button',{name:'Check existing signatures'})).toBeVisible();
});

test('Shapes keeps the last shape and offers the five shapes in its settings',async({page})=>{
  await mountEditor(page);
  await page.getByRole('button',{name:'Shapes',exact:true}).click();
  const shapes=page.getByRole('group',{name:'Shape',exact:true});
  await expect(shapes.getByRole('button')).toHaveText(['Rectangle','Circle','Line','Arrow','Text callout']);
  await shapes.getByRole('button',{name:'Arrow'}).click();
  expect(await page.evaluate(()=>document.querySelector('#editor').pdfEditor.state.tool)).toBe('arrow');
  await page.getByRole('button',{name:'Select',exact:true}).click();await page.getByRole('button',{name:'Shapes',exact:true}).click();
  await expect(page.getByRole('group',{name:'Shape',exact:true}).getByRole('button',{name:'Arrow'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'Shapes',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('one Apply edit sends an image rotation and crop together; Esc brings Download back',async({page})=>{
  const image={id:'img',kind:'image',page:1,x:40,y:40,width:100,height:80,editable:true};
  await mountEditor(page,{objects:[image]});
  await page.locator('[data-pdf-selection]').selectOption('img');
  const primary=page.locator('.ok-pdf-dock .ok-pdf-primary');
  await expect(primary).toHaveText('Download PDF');
  await page.getByLabel('Rotate image').selectOption('90');
  await expect(primary).toHaveText('Apply edit');
  await page.locator('svg[role="application"]').focus();await page.keyboard.press('Escape');
  await expect(primary).toHaveText('Download PDF');
  await page.locator('[data-pdf-selection]').selectOption('img');
  await page.getByLabel('Rotate image').selectOption('90');
  await page.getByText('Crop image · intrinsic pixels').click();await page.getByLabel('Left',{exact:true}).fill('4');
  await primary.click();
  await expect(page.getByRole('status')).toContainText('Changes applied');
  const ops=(await lastRevisionBody(page)).operations;
  expect(ops.map(op=>op.action)).toEqual(['rotate','crop']);
  expect(ops[1]).toMatchObject({object_id:'img',image_crop:[4,0,0,0],rect:[40,40,140,120]});
});

test('the page list shows every page and moves the page view',async({page})=>{
  await mountEditor(page,{pages:12});
  const pages=page.getByRole('navigation',{name:'Pages'}).getByRole('button');
  await expect(pages).toHaveCount(12);
  await expect(pages.first()).toHaveAttribute('aria-current','page');
  await page.getByRole('button',{name:'Page 7',exact:true}).click();
  await expect(page.getByRole('spinbutton',{name:'Page'})).toHaveValue('7');
  await expect(page.getByRole('button',{name:'Page 7',exact:true})).toHaveAttribute('aria-current','page');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('spinbutton',{name:'Page'})).toHaveValue('8');
  await expect(page.locator('.ok-pdf-head')).toContainText('12 pages');
});

test('narrow window: one Tool menu, the mode switch, page entry and at most three counted buttons',async({page})=>{
  await page.setViewportSize({width:390,height:800});
  await mountEditor(page,{pages:2});
  await expect(page.getByRole('link',{name:'Replace…'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Close',exact:true})).toBeVisible();
  await expect(page.getByRole('spinbutton',{name:'Page'})).toHaveValue('1');
  await expect(page.getByRole('group',{name:'Mode'})).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Tool'})).toBeVisible();
  await expect(page.getByRole('group',{name:'Annotate tools'})).toBeHidden();
  await page.getByRole('combobox',{name:'Tool'}).selectOption('add_text');
  await expect(page.getByRole('button',{name:'Edit',exact:true})).toHaveAttribute('aria-pressed','true');
  expect(await countedButtons(page)).toEqual(['Undo','Redo','Download PDF']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('certificate credentials are cleared after provider failure',async({page})=>{
  await mountEditor(page);
  await page.getByRole('button',{name:'Sign',exact:true}).click();
  await page.getByRole('button',{name:'Sign with certificate'}).click();
  await page.getByLabel('Certificate file',{exact:true}).setInputFiles({name:'certificate.p12',mimeType:'application/x-pkcs12',buffer:Buffer.from('certificate')});
  await page.getByLabel('Certificate password / token PIN').fill('wrong-secret');
  await page.locator('.ok-pdf-dock').getByRole('button',{name:'Read certificates'}).click();
  await expect(page.getByLabel('Certificate password / token PIN')).toHaveValue('');await expect(page.getByRole('alert')).toContainText('Incorrect certificate password');
});

test('the page opens at Fit width; Fit page uses the visible area and zoom requests sharper previews',async({page})=>{
  await page.setViewportSize({width:1280,height:900});
  await page.setContent('<main id="editor" class="ok-app"></main>');await page.addStyleTag({content:appCss+tokens+css});await page.addScriptTag({content:script});
  await page.evaluate(()=>{
    window.previewScales=[];
    const doc={id:'fit-document',revision:0,page_count:1,pages:[{page:1,width:450,height:780,rotation:0,crop_box:[0,0,450,780]}],permissions:{can_edit:true,can_sign:true}};
    window.OfficeKitPdfEditor.mount(document.querySelector('#editor'),{apiFetch:async(path)=>{
      if(path==='/api/pdf-documents')return new Response(JSON.stringify(doc));
      if(path.includes('/previews/')){window.previewScales.push(Number(new URLSearchParams(path.split('?')[1]).get('scale')));return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/png'}});}
      if(path.includes('/objects?'))return new Response(JSON.stringify({objects:[]}));
      return new Response('{}');
    }}).openFile(new File(['%PDF-1.7'],'fit.pdf',{type:'application/pdf'}));
  });
  const editor=page.locator('#editor');await expect(editor.getByRole('status')).toContainText('PDF ready');
  const paper=editor.locator('.ok-pdf-paper'),zoom=editor.getByRole('combobox',{name:'Zoom'});
  const area=()=>paper.evaluate(element=>{const stage=element.parentElement,style=getComputedStyle(stage);return {x:stage.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),y:stage.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)};});
  const width=()=>paper.evaluate(element=>element.getBoundingClientRect().width);
  await expect(zoom).toHaveValue('width');
  expect(await width()).toBeCloseTo((await area()).x,0);
  await zoom.selectOption('page');
  await expect.poll(async()=>{const a=await area();return Math.abs(await width()-450*Math.min(a.x/450,a.y/780));}).toBeLessThan(1);
  await zoom.selectOption('1.25');
  expect(await width()).toBeCloseTo(450*1.25,0);
  await zoom.selectOption('4');
  await expect.poll(()=>page.evaluate(()=>Math.max(...window.previewScales))).toBeGreaterThan(1);
  await editor.getByRole('button',{name:'Sign',exact:true}).click();await editor.getByRole('button',{name:'Sign with certificate',exact:true}).click();
  expect(await editor.getByLabel('Certificate source').evaluate(element=>getComputedStyle(element).backgroundImage)).not.toBe('none');
  expect(await editor.locator('.ok-pdf-dock').evaluate(element=>getComputedStyle(element).position)).toBe('static');
  // The page area is the tallest part of the editor: it fills the window between the toolbar and the bottom bar.
  const heights=await editor.evaluate(root=>({layout:root.querySelector('.ok-pdf-layout').getBoundingClientRect().height,head:root.querySelector('.ok-pdf-head').getBoundingClientRect().height,toolbar:root.querySelector('.ok-pdf-toolbar').getBoundingClientRect().height}));
  expect(heights.layout).toBeGreaterThan(500);
  expect(heights.head+heights.toolbar).toBeLessThan(140);
});

test('styled movement, certificate placement and reviewed OCR retain their visible context',async({page})=>{
  await page.setContent('<main id="editor"></main>');await page.addStyleTag({content:tokens+css});await page.addScriptTag({content:script});
  await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=400;canvas.height=600;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,400,600);ctx.fillStyle='black';ctx.fillText('Scanned text',30,60);const png=await new Promise(r=>canvas.toBlob(r));
    window.pdfCalls=[];let revision=0;
    const object={id:'ink',kind:'annotation',page:1,x:20,y:30,width:50,height:40,editable:true,annotation_type:'freehand',text:'',color:'#123456',outer_color:'#abcdef',stroke_width:5,outer_width:3,font:'Courier',font_size:24,points:[[20,30],[70,70]]};
    window.OfficeKitPdfEditor.mount(document.querySelector('#editor'),{apiFetch:async(path,init)=>{
      const body=typeof init.body==='string'?JSON.parse(init.body):null;window.pdfCalls.push({path,body});
      if(path==='/api/pdf-documents')return new Response(JSON.stringify({id:'d',revision:0,page_count:1,pages:[{page:1,width:400,height:600,rotation:0,crop_box:[0,0,400,600]}],permissions:{can_edit:true,can_sign:true}}));
      if(path.includes('/previews/'))return new Response(png);
      if(path.includes('/objects?'))return new Response(JSON.stringify({objects:[object]}));
      if(path.endsWith('/revisions'))return new Response(JSON.stringify({revision:++revision}));
      if(path.endsWith('/ocr-reviews'))return new Response(JSON.stringify({id:'ocr',state:'ready',result:{review_id:'review',regions:[{id:'r1',page:1,rect:[20,520,120,560],text:'Scanned text'}]}}));
      if(path==='/api/pdf-signing-providers')return new Response(JSON.stringify({id:'provider',certificates:[{id:'cert',subject:'Test signer',issuer:'Test issuer',valid_from:'2026-01-01',valid_until:'2027-01-01'}]}));
      return new Response('{}');
    }}).openFile(new File(['%PDF'],'test.pdf'));
  });
  await expect(page.getByRole('status')).toContainText('PDF ready');
  await page.locator('[data-pdf-selection]').selectOption('ink');
  await page.locator('svg[role="application"]').focus();await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('status')).toContainText('Changes applied');
  const move=await page.evaluate(()=>window.pdfCalls.find(c=>c.path.endsWith('/revisions')).body.operations[0]);
  expect(move).toMatchObject({color:'#123456',outer_color:'#abcdef',stroke_width:5,outer_width:3,font:'Courier',font_size:24,points:[[21,30],[71,70]]});
  await page.getByRole('button',{name:'Sign',exact:true}).click();
  await page.getByRole('button',{name:'Sign with certificate',exact:true}).click();
  const dock=page.locator('.ok-pdf-dock');
  await expect(dock.getByRole('button',{name:'Read certificates',exact:true})).toBeVisible();
  await expect(page.locator('.ok-pdf-inspector .btn')).toHaveCount(0);
  await page.getByText('Place by coordinates').click();
  await page.getByLabel('X',{exact:true}).fill('65');
  await expect(page.locator('[data-signature-placement]')).toHaveAttribute('x','65');
  await page.getByLabel('Certificate file',{exact:true}).setInputFiles({name:'a.p12',mimeType:'application/x-pkcs12',buffer:Buffer.from('certificate')});
  await dock.getByRole('button',{name:'Read certificates',exact:true}).click();
  await expect(page.getByText(/Valid: 2026-01-01 — 2027-01-01/)).toBeVisible();
  await expect(dock.getByRole('button',{name:'Sign PDF',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  await page.getByRole('button',{name:'Recognise scanned text',exact:true}).click();
  await dock.getByRole('button',{name:'Recognise this page',exact:true}).click();
  await expect(page.getByRole('img',{name:/Original scan region on page 1/})).toBeVisible();
  await page.getByLabel('Recognised region r1').fill('Corrected scan');
  await page.getByLabel('I reviewed the text and accept page rasterisation and font/layout changes').check();
  await dock.getByRole('button',{name:'Apply reviewed text',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Changes applied');
  await expect(page.getByRole('img',{name:/Original scan region on page 1/})).toBeVisible();
  const apply=await page.evaluate(()=>window.pdfCalls.filter(c=>c.path.endsWith('/revisions')).at(-1).body.operations[0]);
  expect(apply).toMatchObject({kind:'apply_ocr',region_id:'r1',review_id:'review',text:'Corrected scan',rect:[20,520,120,560]});
});
