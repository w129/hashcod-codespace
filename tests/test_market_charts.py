"""Run with the web app's dependencies and Playwright Chromium installed."""

from pathlib import Path
import os
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright


def main():
    tests = Path(__file__).resolve().parent
    modules = Path(os.environ.get('HASHCOD_NODE_MODULES', tests.parent / 'center-empty-state-build/node_modules'))
    tools = {'EURUSD': ('Euro / dólar', 'forex', 'Proveedor A'), 'ACME': ('Acme Corp', 'stock', 'Proveedor B')}
    catalog = [dict(symbol=symbol, name=name, kind=kind, source='import', provider=provider) for symbol, (name, kind, provider) in tools.items()]
    candles = [dict(time=1760000000+i*86400, open=21+i/5, high=23+i/5, low=19+i/5, close=20+i/5, volume=i*14) for i in range(30)]
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        out = Path(tmp)
        subprocess.run([str(modules / '.bin/esbuild'), str(tests / 'market-fixture.jsx'), '--bundle', '--jsx=automatic', f'--outfile={out}/chart.js'], check=True, env={**os.environ, 'NODE_PATH': str(modules)})
        browser = p.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'), args=['--no-sandbox'])
        page = browser.new_page(viewport={'width': 1280, 'height': 920})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def route(request):
            from urllib.parse import parse_qs, urlsplit
            url = urlsplit(request.request.url)
            if url.path == '/':
                return request.fulfill(content_type='text/html', body='<meta charset=utf-8><meta name=viewport content="width=device-width"><link rel=stylesheet href=/chart.css><div id=market-test></div><script src=/chart.js></script>')
            if url.path in ('/chart.css', '/chart.js'):
                return request.fulfill(path=str(out / url.path.lstrip('/')))
            if url.path != '/api/hashcod-market':
                return request.abort()
            params = parse_qs(url.query)
            if 'symbol' not in params:
                return request.fulfill(json={'ok': True, 'instruments': catalog})
            symbol, interval = params['symbol'][0], params['interval'][0]
            return request.fulfill(json={'ok': True, 'instrument': next(x for x in catalog if x['symbol'] == symbol), 'interval': interval, 'candles': candles if interval != '1w' else [], 'availableIntervals': ['1d', '4h']})

        page.route('**/*', route)
        page.goto('http://127.0.0.1:33590/')
        page.get_by_text('Proveedor A', exact=True).wait_for()
        page.locator('.hmarket-canvas canvas').first.wait_for()
        page.get_by_role('button', name='Indicadores').click()
        page.get_by_text('RSI 14', exact=True).wait_for()
        assert page.locator('.hmarket-chart-mark').get_attribute('src') == '/favicon.svg'
        assert page.get_by_role('link', name='TradingView Lightweight Charts', exact=False).count() == 1
        for mode in ('line', 'candles'):
            page.get_by_label('Tipo de gráfico').select_option(mode)
            page.locator('.hmarket-canvas canvas').first.wait_for()
            assert not page.get_by_role('alert').count(), mode
        page.get_by_label('Buscar instrumentos').fill('ACME')
        page.get_by_role('button', name='ACME Acme Corp Acciones').click()
        page.get_by_text('Proveedor B', exact=True).wait_for()
        page.get_by_role('button', name='1 sem', exact=True).click()
        page.get_by_text('Disponibles:', exact=False).wait_for()
        for width in (1920, 1637, 1280, 1024, 980, 800, 640, 390, 320):
            page.set_viewport_size({'width': width, 'height': 860})
            bounds = page.locator('.hmarket').bounding_box()
            assert bounds['width'] <= 801 and bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= width + 1, (width, bounds)
            if width >= 980:
                assert bounds['x'] >= 134 and width - bounds['x'] - bounds['width'] >= 134, (width, bounds)
            assert page.locator('html').evaluate('(x) => x.scrollWidth <= x.clientWidth'), f'horizontal overflow at {width}px'
        page.set_viewport_size({'width': 390, 'height': 860})
        page.get_by_label('Seleccionar instrumento').select_option('EURUSD')
        page.get_by_text('Proveedor A', exact=True).wait_for()
        page.locator('.hmarket-canvas canvas').first.wait_for()
        assert page.locator('html').evaluate('(x) => x.scrollWidth <= x.clientWidth'), 'mobile horizontal overflow'
        assert not errors, errors
        browser.close()
    print('Market chart browser flow passed')


if __name__ == '__main__':
    main()
