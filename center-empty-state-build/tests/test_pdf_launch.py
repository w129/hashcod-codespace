from pathlib import Path
from playwright.sync_api import sync_playwright
import os
import subprocess
import tempfile
import time

here = Path(__file__).resolve().parent
work = tempfile.TemporaryDirectory(prefix='hashcod-pdf-launch-')
build = Path(work.name)
modules = Path(os.environ.get('HASHCOD_NODE_MODULES', here.parent/'node_modules'))
subprocess.run([str(modules/'.bin/esbuild'), str(here/'pdf-launch.fixture.jsx'), '--bundle', '--format=iife', '--jsx=automatic', '--outfile='+str(build/'test-launch.js')], check=True)
base = 'https://hashcodcodespace.dev'
editor = 'https://apps.p.hashcodcodespace.dev'
publication = dict(id='a'*32, slug='informe', name='Informe.pdf',
                   url='https://docs.p.hashcodcodespace.dev/d/'+'a'*32+'/informe.pdf',
                   sha256='b'*64, expiresAt=int(time.time())+86400, visibility='password', download=False, status='active')
publications = []
mutations = []

def route_request(route):
    req = route.request
    url = req.url
    if url == base+'/':
        return route.fulfill(content_type='text/html', body='<meta charset=utf-8><link rel=stylesheet href=/test.css><div id=root></div><script src=/test.js></script>')
    if url == base+'/test.js':
        return route.fulfill(content_type='text/javascript', path=str(build/'test-launch.js'))
    if url == base+'/test.css':
        return route.fulfill(content_type='text/css', path=str(build/'test-launch.css'))
    if url == editor+'/':
        return route.fulfill(content_type='text/html', body='''<button id=save>Save PDF</button><script>
        const parentOrigin='https://hashcodcodespace.dev';
        window.addEventListener('message', e => {if(e.origin!==parentOrigin)return;if(e.data.type==='hashcod:stirling-host')window.parent.postMessage({type:'hashcod:stirling-ready'},parentOrigin);if(e.data.type==='hashcod:stirling-saved')document.body.dataset.saved=e.data.ok;});
        document.getElementById('save').onclick=()=>{const bytes=new TextEncoder().encode('%PDF-1.4\\nTest').buffer;window.parent.postMessage({type:'hashcod:stirling-save',id:crypto.randomUUID(),name:'Informe.pdf',bytes},parentOrigin,[bytes]);};
        </script>''')
    if url == base+'/api/pdf-launch':
        if req.method == 'GET':
            return route.fulfill(json={'ok':True,'publications':publications})
        body=req.post_data_buffer or b''
        mutations.append(body)
        if b'\r\n\r\ncreate\r\n' in body:
            assert b'%PDF-1.4' in body and b'\r\n\r\npassword\r\n' in body and b'\r\n\r\n0\r\n' in body
            publications[:] = [publication.copy()]
            return route.fulfill(json={'ok':True,'publication':publication})
        assert b'\r\n\r\nrevoke\r\n' in body
        publications[0]['status'] = 'revoked'
        return route.fulfill(json={'ok':True,'publication':publications[0]})
    return route.fulfill(status=404, body='Not found')

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1200,'height':900})
    page.route('**/*',route_request)
    page.goto(base+'/')
    page.get_by_role('button',name='Abrir Stirling PDF').click()
    page.get_by_role('button',name='Launch PDF').click()
    page.get_by_text('Primero guarda un PDF',exact=False).wait_for()
    assert page.get_by_role('button',name='Publicar PDF').is_disabled() and not mutations
    page.get_by_role('button',name='Volver al editor').first.click()
    page.frame_locator('iframe').get_by_role('button',name='Save PDF').click()
    page.get_by_text('Guardado en Files.',exact=True).wait_for()
    assert page.evaluate('window.savedLocally') == [{'name':'Informe.pdf','size':13}]
    page.get_by_role('button',name='Launch PDF').click()
    assert page.get_by_label('Documento guardado').input_value() == 'Informe.pdf'
    page.get_by_label('Visibilidad').select_option('password')
    page.get_by_label('Contraseña',exact=True).fill('test-only-password')
    page.get_by_label('Mostrar opción de descarga').uncheck()
    assert page.get_by_role('button',name='Publicar PDF').is_disabled() and not mutations
    page.get_by_label('Confirmo que deseo publicar',exact=False).check()
    page.get_by_role('button',name='Publicar PDF').click()
    page.get_by_text('PDF publicado. Ya puedes compartir',exact=False).wait_for()
    page.get_by_role('link',name=publication['url']).wait_for()
    page.get_by_role('button',name='Código QR').click()
    page.get_by_alt_text('Código QR del enlace al PDF').wait_for()
    assert page.get_by_alt_text('Código QR del enlace al PDF').get_attribute('src').startswith('data:image/png;')
    page.set_viewport_size({'width':390,'height':844})
    assert page.locator('.hpl-grid').evaluate('(e) => e.scrollWidth <= e.clientWidth')
    page.get_by_role('button',name='Revocar',exact=True).click()
    page.get_by_role('button',name='Confirmar revocación').click()
    page.get_by_text('Publicación revocada.',exact=True).wait_for()
    page.get_by_text('Revocado',exact=True).wait_for()
    assert len(mutations)==2
    assert not page.get_by_role('link',name=publication['url']).count()
    print('PASS: save bridge, explicit consent, password config, real QR, mobile layout, revoke with mocked API')
    browser.close()
