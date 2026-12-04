"""Exercise the actual Caddy template against isolated loopback upstreams."""
from contextlib import contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest

ROOT=Path(__file__).resolve().parents[1]
BINARY=os.environ.get('CADDY_BINARY') or shutil.which('caddy')

def port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));return sock.getsockname()[1]

class Upstream(BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        code=200 if self.path=='/ready' else 503 if self.path=='/503' else 500
        data=b'healthy fixture' if code==200 else b'private-upstream-error-must-not-leak'
        self.send_response(code);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)

@unittest.skipUnless(BINARY,'CADDY_BINARY is required for real gateway tests')
class GatewayErrorTests(unittest.TestCase):
    @contextmanager
    def gateway(self,web_down=False):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary);listen,missing_api=port(),port()
            upstream=ThreadingHTTPServer(('127.0.0.1',0),Upstream)
            thread=threading.Thread(target=upstream.serve_forever,daemon=True);thread.start()
            template=(ROOT/'Caddyfile').read_text(encoding='utf-8-sig')
            template=template.replace(':{$HTTP_PORT}',f'http://127.0.0.1:{listen}').replace('bind 0.0.0.0','bind 127.0.0.1').replace('127.0.0.1:8000',f'127.0.0.1:{missing_api}').replace('127.0.0.1:3000',f'127.0.0.1:{missing_api if web_down else upstream.server_port}')
            config=root/'Caddyfile';config.write_text('{\n\tadmin off\n\tpersist_config off\n}\n'+template,encoding='utf-8')
            environment={**os.environ,'XDG_CONFIG_HOME':str(root/'config'),'XDG_DATA_HOME':str(root/'data'),'APPDATA':str(root/'appdata')}
            subprocess.run([BINARY,'validate','--config',str(config),'--adapter','caddyfile'],check=True,capture_output=True,env=environment)
            with (root/'run.log').open('wb') as log:
                process=subprocess.Popen([BINARY,'run','--config',str(config),'--adapter','caddyfile'],cwd=root,stdout=log,stderr=log,env=environment,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
                try:
                    for _ in range(100):
                        if process.poll() is not None:raise AssertionError((root/'run.log').read_text())
                        try:
                            with socket.create_connection(('127.0.0.1',listen),timeout=.1):break
                        except OSError:time.sleep(.05)
                    else:raise AssertionError('Caddy did not start')
                    yield listen
                finally:
                    process.terminate();process.wait(timeout=10)
                    upstream.shutdown();upstream.server_close();thread.join(timeout=3)

    def read(self,listen,path):
        connection=HTTPConnection('127.0.0.1',listen,timeout=5)
        try:
            connection.request('GET',path);response=connection.getresponse();return response.status,response.read(),dict(response.getheaders())
        finally:connection.close()

    def test_upstream_500_is_an_independent_html_screen_and_api_outage_remains_json(self):
        with self.gateway() as listen:
            code,body,headers=self.read(listen,'/')
            self.assertEqual(code,500);self.assertIn('text/html',headers['Content-Type'])
            self.assertIn('Панель временно недоступна'.encode(),body)
            self.assertNotIn(b'private-upstream-error',body)
            self.assertIn(b'location.reload()',body);self.assertIn(b'location.hostname',body)
            self.assertEqual(headers['Cache-Control'],'no-store')
            self.assertEqual(self.read(listen,'/503')[0],503)
            code,body,headers=self.read(listen,'/api/health')
            self.assertEqual(code,502);self.assertIn('application/json',headers['Content-Type'])
            self.assertIn('detail',json.loads(body));self.assertNotIn(b'<html',body)
            code,body,_=self.read(listen,'/ready')
            self.assertEqual(code,200);self.assertEqual(body,b'healthy fixture')

    def test_dead_frontend_still_returns_an_html_screen_without_frontend_assets(self):
        with self.gateway(web_down=True) as listen:
            code,body,headers=self.read(listen,'/')
            self.assertEqual(code,502);self.assertIn('text/html',headers['Content-Type'])
            self.assertIn('Панель временно недоступна'.encode(),body)
            self.assertNotIn(b'src="/',body);self.assertNotIn(b'127.0.0.1',body)

if __name__=='__main__':unittest.main()
